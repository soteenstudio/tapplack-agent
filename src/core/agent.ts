/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Agent engine.
 *
 * Holds no provider-specific logic: it builds the composed system prompt, drives
 * the tool-calling loop, and emits a structured run record (tokens, latency,
 * provider actually used, tool calls). The loop is bounded on three axes —
 * tool rounds, wall clock, and total tokens — so a misbehaving model cannot
 * burn a free-tier quota in one invocation.
 */

import { executeTool } from '../tools/index.js';
import { userText } from '../types.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import type {
  CompanyConfig,
  ConversationMessage,
  FileChangeEvent,
  LLMResponse,
  PendingApproval,
  ProviderId,
  RoleConfig,
  RoleId,
  RuntimeConfig,
  SkillDefinition,
  Tool,
  ToolCall,
  ToolContext,
  ToolDefinition,
  ToolResult,
} from '../types.js';
import type { ProviderFactory } from '../providers/provider.factory.js';
import type { Logger } from '../utils/logger.js';
import { skillsForAgent } from '../skills/index.js';
import { buildCompanyContext, getRolePrompt } from '../prompts/roles.prompt.js';
import { composeSystemPrompt } from '../prompts/base.prompt.js';

export interface AgentInvocation {
  /** The brief from the manager, or the raw user task for the CEO. */
  brief: string;
  /** Outputs from previous roles, already trimmed by the orchestrator. */
  context?: string;
  /** Abort signal shared by the whole orchestration. */
  signal?: AbortSignal;
  /** Hard ceiling on total tokens for this invocation. */
  tokenBudget?: number;
  /** Side-effect actions already applied by the operator (across invocations).
   *  The agent must not repeat them; they are also used to skip re-execution. */
  appliedActions?: { tool: string; args: Record<string, unknown> }[];
  /** Paths to temp files containing error logs from previous failed attempts. */
  errorLogPaths?: string[];
}

export interface ToolTrace {
  name: string;
  ok: boolean;
  args: Record<string, unknown>;
  resultPreview: string;
}

export interface AgentRunRecord {
  role: RoleId;
  title: string;
  model: string;
  provider: string;
  /** Every provider tried, in order, with outcome. */
  providerTrail: string[];
  attempts: number;
  latencyMs: number;
  toolRounds: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  finishReason: string;
  tools: ToolTrace[];
  /** Skill ids preloaded or loaded through `use_skill`. */
  skills: string[];
  output: string;
  /** Set when the agent stopped on a side-effect action awaiting human apply. */
  pendingApproval: PendingApproval | null;
  /** Side-effect actions applied during this invocation (in order). */
  appliedActions: { tool: string; args: Record<string, unknown> }[];
  /** Path to a temp file containing the full error log, if the run failed. */
  errorLogPath?: string;
  /** v0.2026.2: subagent calls made from this invocation. */
  subagentCalls?: number;
  /** v0.2026.2: skill ids created during this invocation. */
  skillsCreated?: string[];
  /** v0.2026.2: bounded questions asked during this invocation. */
  interventions?: number;
  /** v0.2026.2: whether the outcome was independently reviewed. */
  verified?: boolean;
}

export interface AgentDeps {
  company: CompanyConfig;
  factory: ProviderFactory;
  runtime: RuntimeConfig;
  logger: Logger;
  tools: Map<string, Tool>;
  /** Optional hook used by the CLI to stream file changes as diffs. */
  onFileChange?: (event: FileChangeEvent) => void;
  /** Optional hook used by the CLI to stream live command output into the TUI. */
  onToolOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  /** Directory where error log files are written. */
  errorLogsDir?: string;
  /** v0.2026.2 tools injected by the orchestrator (delegate, ask_user, create_skill). */
  extraTools?: Tool[];
  /** v0.2026.2 depth/budget/mutex/ask hooks handed to those tools. */
  featureContext?: {
    depth?: number;
    callBudget?: number;
    writeMutex?: ToolContext['writeMutex'];
    askUser?: ToolContext['askUser'];
  };
}

const MAX_CONTEXT_CHARS = 24_000;
const MAX_TOOL_RESULT_CHARS = 12_000;
const DEFAULT_SKILL_BUDGET = 16_000;

export class Agent {
  readonly role: RoleConfig;
  private readonly deps: AgentDeps;
  private readonly logger: Logger;
  private readonly systemPrompt: string;
  private readonly tools: Tool[];
  private readonly skillSection: string;
  private readonly skillsUsed = new Set<string>();
  private readonly autoApply: boolean;
  private errorLogDir: string;
  private pendingApproval: PendingApproval | null = null;
  /** Side-effect actions already applied (carried from a previous invocation or applied earlier in this one). */
  private appliedActions: { tool: string; args: Record<string, unknown> }[] = [];
  private appliedSignatures = new Set<string>();
  private lastErrorLogPath: string | null = null;

  constructor(role: RoleConfig, deps: AgentDeps) {
    this.role = role;
    this.deps = deps;
    this.logger = deps.logger.child(role.id);
    this.tools = this.resolveTools(role.tools);

    const skillSetup = this.prepareSkills();
    this.tools.push(...skillSetup.extraTools);
    this.tools.push(...(deps.extraTools ?? []));
    this.skillSection = skillSetup.section;
    this.systemPrompt = this.buildSystemPrompt();

    // Create a unique error log directory for this agent invocation.
    const baseDir = deps.errorLogsDir ?? join(tmpdir(), 'tapplack-agent-errors');
    this.errorLogDir = baseDir;
    this.autoApply = this.role.autoApply ?? true;
  }

  /** Definition list handed to the provider — single source for the tool loop. */
  get toolDefinitions(): ToolDefinition[] {
    return this.tools.map((t) => t.definition);
  }

  get model(): string {
    if (this.role.model) return this.role.model;
    const providerConfig = this.deps.company.providers.find((p) => p.id === this.role.provider);
    return providerConfig?.defaultModel ?? 'unknown';
  }

  async invoke(input: AgentInvocation): Promise<AgentRunRecord> {
    const startedAt = performance.now();
    const providerTrail: string[] = [];
    const toolTrace: ToolTrace[] = [];

    const messages: ConversationMessage[] = [
      userText(
        this.buildUserMessage(
          input.brief,
          input.context,
          input.appliedActions,
          input.errorLogPaths,
        ),
      ),
    ];

    const tokenBudget = input.tokenBudget ?? 120_000;
    let inputTokens = 0;
    let outputTokens = 0;
    let toolRounds = 0;
    let attempts = 0;
    let last: LLMResponse | null = null;
    let text = '';

    const controller = new AbortController();
    const parentSignal = input.signal;
    const onAbort = (): void => controller.abort();
    parentSignal?.addEventListener('abort', onAbort, { once: true });
    this.pendingApproval = null;
    this.appliedActions = [];
    this.lastErrorLogPath = null;

    // Ensure the error log directory exists for this invocation.
    await mkdir(this.errorLogDir, { recursive: true });
    this.errorLogDir = await mkdtemp(join(this.errorLogDir, `run-${Date.now()}-`));
    this.appliedSignatures.clear();
    for (const action of input.appliedActions ?? []) {
      const sig = signature(action.tool, action.args);
      this.appliedSignatures.add(sig);
      this.appliedActions.push(action);
    }

    try {
      while (toolRounds <= this.deps.runtime.maxToolRounds) {
        const remainingBudget = tokenBudget - (inputTokens + outputTokens);
        if (remainingBudget <= 1_000) {
          this.logger.warn(`token budget exhausted (${tokenBudget}); returning partial output`);
          break;
        }

        const response = await this.deps.factory.resolveChain({
          chain: this.providerChain(),
          runtime: this.deps.runtime,
          request: {
            system: this.systemPrompt,
            messages,
            temperature: this.role.temperature,
            maxTokens: Math.min(this.role.maxTokens, remainingBudget),
            signal: controller.signal,
            ...(this.tools.length > 0 ? { tools: this.toolDefinitions } : {}),
          },
          onAttempt: (info) => {
            attempts += 1;
            providerTrail.push(
              info.error
                ? `${info.provider}:${info.model} attempt ${info.attempt} failed (${info.error.message.slice(0, 120)}) backoff ${info.delayMs}ms`
                : `${info.provider}:${info.model} attempt ${info.attempt}`,
            );
            if (info.error) {
              this.logger.warn(
                `${info.provider} attempt ${info.attempt} failed; retrying in ${info.delayMs}ms`,
                { error: info.error.message.slice(0, 200) },
              );
            }
          },
        });

        attempts += 1;
        last = response;
        inputTokens += response.usage.inputTokens;
        outputTokens += response.usage.outputTokens;
        providerTrail.push(`${response.provider}:${response.model} ok (${response.latencyMs}ms)`);

        if (response.text.trim().length > 0) text = response.text;

        if (response.toolCalls.length === 0) break;

        toolRounds += 1;
        this.logger.info(
          `tool round ${toolRounds}/${this.deps.runtime.maxToolRounds}: ${response.toolCalls.map((c) => c.name).join(', ')}`,
          { tokens: response.usage.totalTokens },
        );

        const assistantMessage: ConversationMessage = {
          role: 'assistant',
          content: [
            ...(response.text.trim() ? [{ type: 'text' as const, text: response.text }] : []),
            ...response.toolCalls.map((call) => ({
              type: 'tool_use' as const,
              id: call.id,
              name: call.name,
              input: call.arguments,
            })),
          ],
          ...(response.providerRaw === undefined ? {} : { providerRaw: response.providerRaw }),
        };

        const resultBlocks = await this.runTools(response.toolCalls, toolTrace, controller.signal);
        messages.push(assistantMessage, { role: 'user', content: resultBlocks });

        // A side-effect action asked for human application; stop the loop and
        // let the operator decide (auto-apply now, or apply manually).
        if (this.pendingApproval) break;
      }
    } finally {
      parentSignal?.removeEventListener('abort', onAbort);
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    const record: AgentRunRecord = {
      role: this.role.id,
      title: this.role.title,
      model: last?.model ?? this.model,
      provider: last?.provider ?? this.role.provider,
      providerTrail,
      attempts,
      latencyMs,
      toolRounds,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      finishReason: this.pendingApproval ? 'approval_pending' : (last?.finishReason ?? 'error'),
      tools: toolTrace,
      skills: [...this.skillsUsed],
      output: text.trim(),
      pendingApproval: this.pendingApproval,
      appliedActions: [...this.appliedActions],
      ...(this.lastErrorLogPath ? { errorLogPath: this.lastErrorLogPath } : {}),
    };

    this.logger.success(
      `done in ${latencyMs}ms — ${record.totalTokens} tokens, ${toolRounds} tool rounds via ${record.provider}`,
    );

    return record;
  }

  /* ------------------------------------------------------------------------ */

  private providerChain(): ProviderId[] {
    return [this.role.provider, ...this.role.fallback];
  }

  private resolveTools(names: RoleConfig['tools']): Tool[] {
    const resolved: Tool[] = [];
    for (const name of names) {
      const tool = this.deps.tools.get(name);
      if (!tool) throw new Error(`Role ${this.role.id} requests unregistered tool "${name}"`);
      resolved.push(tool);
    }
    return resolved;
  }

  /**
   * Build the skill section of the system prompt and, in auto mode, the
   * synthetic `use_skill` tool.
   *
   * Manual is the predictable/cheap path: only pinned skills are present.
   * Auto injects a compact catalogue and lets the model fetch full text on
   * demand — convenient, but a load is an extra round trip, so it can be more
   * expensive than pinning the skills you know you need.
   */
  private prepareSkills(): { section: string; extraTools: Tool[] } {
    const mode = this.role.skillMode ?? 'off';
    if (mode === 'off') return { section: '', extraTools: [] };

    const registry = this.deps.company.skills;
    const pinnedIds = this.role.skills ?? [];
    const pinned = skillsForAgent(registry, pinnedIds);
    const budget = this.role.skillBudget ?? DEFAULT_SKILL_BUDGET;

    if (mode === 'manual') {
      if (pinned.length === 0) return { section: '', extraTools: [] };
      for (const skill of pinned) this.skillsUsed.add(skill.id);
      const perSkill = Math.max(2_000, Math.floor(budget / pinned.length));
      const body = pinned
        .map(
          (skill) =>
            `## ${skill.name} (\`${skill.id}\`)\n${clamp(skill.instructions, perSkill)}`,
        )
        .join('\n\n');
      return {
        section: `\n\n# SKILLS (PRELOADED)\nThe operator attached these skills. Apply the ones relevant to the task; do not mention this section.\n\n${clamp(body, budget)}`,
        extraTools: [],
      };
    }

    // auto
    const catalog = Object.values(registry).sort((a, b) => a.id.localeCompare(b.id));
    if (catalog.length === 0) return { section: '', extraTools: [] };

    const pinnedSet = new Set(pinned.map((skill) => skill.id));
    for (const skill of pinned) this.skillsUsed.add(skill.id);

    const perSkill = Math.max(2_000, Math.floor(budget / Math.max(1, pinned.length)));
    const pinnedBody =
      pinned.length > 0
        ? `## PRELOADED (apply when relevant)\n${pinned
            .map(
              (skill) =>
                `### ${skill.name} (\`${skill.id}\`)\n${clamp(skill.instructions, perSkill)}`,
            )
            .join('\n\n')}`
        : '';

    const available = catalog.filter((skill) => !pinnedSet.has(skill.id));
    const catalogBody =
      available.length > 0
        ? `## AVAILABLE SKILLS\n${available
            .map((skill) => `- \`${skill.id}\`: ${skill.description}`)
            .join('\n')}`
        : '';

    const section = [
      '\n\n# SKILLS (AUTO)',
      'Load a skill with the `use_skill` tool when it materially helps the task.',
      'Each load is an extra tool round and costs tokens. Load only what the task needs.',
      catalogBody,
      pinnedBody,
    ]
      .filter((part) => part.length > 0)
      .join('\n\n');

    const extraTools =
      available.length > 0
        ? [createUseSkillTool(available, this.skillsUsed, Math.max(2_000, budget))]
        : [];

    return { section, extraTools };
  }

  private async runTools(
    calls: ToolCall[],
    trace: ToolTrace[],
    signal: AbortSignal,
  ): Promise<ConversationMessage['content']> {
    const ctx: ToolContext = {
      workspaceDir: this.deps.runtime.workspaceDir,
      signal,
      log: (line) => this.logger.debug(line),
      ...(this.deps.onFileChange
        ? {
            onFileChange: (change) =>
              this.deps.onFileChange?.({ role: this.role.id, change }),
          }
        : {}),
      ...(this.deps.onToolOutput ? { onOutput: this.deps.onToolOutput } : {}),
      ...(this.deps.featureContext ?? {}),
    };

    const blocks: ConversationMessage['content'] = [];

    for (const call of calls) {
      const tool = this.tools.find((t) => t.definition.name === call.name);
      if (!tool) {
        const message = `Unknown tool "${call.name}". Available: ${this.tools.map((t) => t.definition.name).join(', ')}`;
        const logPath = await this.writeErrorLog(call.name || 'unknown_tool', message);
        const content = `[ERROR LOG SAVED TO: ${logPath}]\n${message}\nRead the log file if you need the full details, then pick a valid tool.`;
        trace.push({ name: call.name, ok: false, args: call.arguments, resultPreview: content.slice(0, 240) });
        blocks.push({
          type: 'tool_result',
          toolUseId: call.id,
          name: call.name,
          content,
          isError: true,
        });
        continue;
      }

      const isSideEffecting = call.name === 'write_file' || call.name === 'run_command';
      const sig = signature(call.name, call.arguments);

      // Never re-execute the same side-effecting action within one invocation:
      // a model that loops on the same write would otherwise burn tool rounds and,
      // across invocations, could trigger an endless apply → repeat → apply cycle.
      if (isSideEffecting && this.appliedSignatures.has(sig)) {
        trace.push({ name: call.name, ok: true, args: call.arguments, resultPreview: 'already applied' });
        blocks.push({
          type: 'tool_result',
          toolUseId: call.id,
          name: call.name,
          content: `Already applied earlier in this invocation: ${call.name}. No change needed.`,
        });
        continue;
      }

      // Side-effecting actions (file writes, shell commands) require a human
      // to apply them first unless the operator enabled auto-apply on the agent.
      if (isSideEffecting && !this.autoApply) {
        const message = `Action "${call.name}" was blocked: this agent has autoApply disabled. Re-enable it with agents.<id>.autoApply (or /skills mode <agent> auto) to let the agent apply this action itself.`;
        this.pendingApproval = {
          agentId: this.role.id,
          tool: call.name,
          args: call.arguments,
          reason: message,
        };
        trace.push({ name: call.name, ok: false, args: call.arguments, resultPreview: message });
        blocks.push({
          type: 'tool_result',
          toolUseId: call.id,
          name: call.name,
          content: message,
          isError: true,
        });
        continue;
      }

      let result: ToolResult;
      try {
        result = await executeTool(tool, call.id, call.arguments, ctx);
      } catch (error) {
        // Belt-and-suspenders: executeTool is designed never to throw, but if it
        // ever does we treat it as a tool failure rather than killing the agent loop.
        result = {
          toolCallId: call.id,
          name: call.name,
          ok: false,
          content: `Tool executor crashed: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      // Offload the full error detail (message / stack / stderr) to a temp file
      // so the context window is not filled with log text. The agent receives a
      // short summary plus the log path, and can read the file selectively when
      // it needs to debug.
      let content: string;
      if (!result.ok) {
        const logPath = await this.writeErrorLog(result.name, result.content);
        content = `[ERROR LOG SAVED TO: ${logPath}]\n${this.errorSummary(result.name, result.content)}\nRead the log file above selectively with read_file if you need the full details for debugging.`;
      } else {
        content = clamp(result.content, MAX_TOOL_RESULT_CHARS);
      }

      if (isSideEffecting && result.ok && !this.appliedSignatures.has(sig)) {
        this.appliedSignatures.add(sig);
        this.appliedActions.push({ tool: call.name, args: call.arguments });
      }

      trace.push({
        name: result.name,
        ok: result.ok,
        args: call.arguments,
        resultPreview: content.slice(0, 240),
      });

      blocks.push({
        type: 'tool_result',
        toolUseId: call.id,
        name: result.name,
        content,
        ...(result.ok ? {} : { isError: true }),
      });
    }

    return blocks;
  }

  /**
   * Write an error message to a temp file and return its path. Keeps long
   * error text out of the conversation context.
   */
  private async writeErrorLog(toolName: string, error: string): Promise<string> {
    const safeName = toolName.replace(/[^a-z0-9_-]/gi, '_');
    const fileName = `${safeName}-${Date.now()}.log`;
    const filePath = join(this.errorLogDir, fileName);
    await writeFile(filePath, error, 'utf8');
    this.lastErrorLogPath = filePath;
    return filePath;
  }

  /**
   * Extract a one-line error-type summary so the agent can decide its next
   * approach without reading the whole log file. Part of the graceful-recovery
   * pipeline: every failed tool result is offloaded to a temp file and the
   * agent is expected to inspect the cause and try an alternative.
   */
  private errorSummary(_toolName: string, content: string): string {
    const lower = content.toLowerCase();
    if (lower.includes('not whitelisted') || lower.includes('command rejected')) {
      return 'command rejected by policy';
    }
    // Command-not-found / ENOENT on the executable (not a file read error).
    if ((lower.includes('command not found') || lower.includes('enoent')) &&
        (lower.includes('is not executable on path') || lower.includes('spawn error') || lower.includes('not found on path'))) {
      return 'command not found on PATH';
    }
    // EINVAL must be classified before the generic exit/spawn summaries: a
    // failed spawn reports exit=null plus "spawn error", which would otherwise
    // mask the EINVAL cause.
    if (lower.includes('einval')) return 'spawn failed with EINVAL';
    if (lower.includes('exit=') && lower.includes('!== 0') === false) {
      return 'command exited non-zero';
    }
    if (lower.includes('timed out') || lower.includes('timeout')) return 'command timed out';
    if (lower.includes('spawn error')) return 'command failed to spawn';
    if (lower.includes('failed to read') || lower.includes('enoent')) return 'file read failed';
    if (lower.includes('failed to write')) return 'file write failed';
    if (lower.includes('failed to delete')) return 'file delete failed';
    if (lower.includes('failed to rename')) return 'file rename failed';
    if (lower.includes('search failed')) return 'web search failed';
    if (lower.includes('fetch failed')) return 'web fetch failed';
    if (lower.includes('unknown tool') || lower.includes('unknown skill')) {
      return 'unknown tool / skill';
    }
    if (lower.includes('stack trace')) return 'runtime error';
    return 'tool error';
  }

  private buildSystemPrompt(): string {
    const { company } = this.deps;
    const peers = company.workflowOrder
      .filter((id) => id !== this.role.id)
      .map((id) => company.roles[id]?.title)
      .filter((title): title is string => Boolean(title));

    const reportsTo = this.role.reportsTo
      ? (company.roles[this.role.reportsTo]?.title ?? this.role.reportsTo)
      : null;

    const spec = getRolePrompt(this.role.id);
    const basePrompt = this.role.prompt?.trim() || spec.prompt;
    const rolePrompt = [
      basePrompt,
      this.role.rules?.trim() ? `## Rules\n${this.role.rules.trim()}` : '',
      this.role.outputContract?.trim()
        ? `## Output contract\n${this.role.outputContract.trim()}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const companyContext = buildCompanyContext({
      companyName: company.name,
      tagline: company.tagline,
      mission: company.mission,
      roleTitle: this.role.title,
      division: this.role.division,
      reportsTo,
      peers,
      workspaceDir: '.',
    });

    const toolNote =
      this.tools.length > 0
        ? `\n\n# TOOLS AVAILABLE TO YOU\n${this.tools
            .map((t) => `- ${t.definition.name}: ${t.definition.description.split('.')[0]}.`)
            .join('\n')}\nUse tools to inspect reality before asserting it. Paths are workspace-relative. IMPORTANT: This project has "type": "module" in package.json, so all .js files are ES modules. Use import/export syntax, NOT require(). If you need CommonJS, rename the file to .cjs. Before running any file with node, ALWAYS verify it exists first using read_file or list_dir. Always include the full file extension (e.g. node add.js, NOT node add). Never wrap a shell command inside node: node's -c/--check flags syntax-check a FILE, so running \`node -c "git status"\` looks for a file named "git status" and fails with "Cannot find module". Run commands directly as their own executable (e.g. \`git status\`, not \`node -c "git status"\`). Check workspace contents before executing commands. If the task requires a feature, library, API, or fact you do not know or are unsure about, you MUST search the web first using web_search and then web_fetch to read the official documentation or current reference. Do not guess versions, syntax, or behavior. Always verify against real sources before writing code. After writing code, you MUST test it using available tools (run_command, node, tsc, etc.) and verify it works correctly. If there is any error, fix it immediately and test again. Do not stop until the code runs without errors or you have genuinely exhausted all reasonable fixes.`
        : '\n\n# TOOLS AVAILABLE TO YOU\nNone. You reason and write only; you cannot read files or run commands.';

    const errorLogNote = `
# ERROR LOG FILES (read selectively to protect the context window)
When a tool result begins with "[ERROR LOG SAVED TO: <path>]", the full error
detail (message, stack trace, exit code, stderr) has been written to that
temporary file. You receive only a short summary plus the path above.

Rules for reading error logs:
- A failed tool result is part of the execution flow, not a crash and not the
  end of the task. You MUST evaluate the root cause and continue with a
  corrective or alternative step; never stop silently on an error.
- Do NOT paste the whole log file into the conversation unless absolutely needed.
- Read it selectively with read_file (you can use start_line / end_line) only
  when you need the full details to debug.
- After reading, state the cause to yourself and choose a different approach
  (different command, read related files first, write a simpler version, use
  web_search/web_fetch for docs). Do not repeat the exact same failing action.
- Before reporting failure, try at least two different approaches.
- Only emit \`TASK STATUS: aborted\` followed by a short reason if you have
  genuinely exhausted reasonable alternatives and cannot proceed.`;

    const gitNote = `
# GIT WORKFLOW (strict guardrails — enforced by the executor)
Git add / commit / checkout / push are available, but the following rules are
mandatory and violations are rejected by the executor:

1. Always inspect before staging. Before \`git add\`, run \`git status\` and
   \`git diff\` to review exactly what will be staged. Never stage temp/error
   log files, \`.env\`, \`node_modules\`, build output, or unrelated files.
   Stage only the files you intentionally changed for this task.

2. Verify before committing. Run the task's main verification commands
   (e.g. \`node\`, \`tsc\`, tests) and confirm they pass before committing.
   Do not commit half-baked or broken code.

3. Commit message format. Use Conventional Commits:
   <type>(<scope>): <description>
   Valid types: feat, fix, refactor, chore, docs, test, style, perf, ci, build, revert.
   Example: feat(auth): add login endpoint. Generic messages like "update" or
   "fix" are rejected by the executor. A -m/--message flag is required.

4. Branch naming. Branch names must be lowercase with digits, hyphens, or
   slashes only (e.g. feat/login, fix/navbar, agent/readme). No spaces or
   special characters. Use a type prefix: feat/, fix/, refactor/, chore/,
   docs/, test/, style/, perf/, ci/, build/, revert/, or agent/.

5. Checkout branches only. Use \`git checkout -b <branch-name>\` to create a
   new feature branch, or \`git checkout <branch-name>\` to switch to an
   existing branch. Before switching branches, run \`git status\` to ensure
   there are no uncommitted changes that could be overwritten or cause
   confusion — commit or stash them first. Blocked: \`git checkout -- <file>\`,
   \`git checkout .\`, and checkout to a commit hash or tag (detached HEAD).

6. Branch protection. Never commit or push directly on \`main\` or \`master\`.
   If the active branch is \`main\` or \`master\`, create a feature branch first
   (\`git checkout -b <feature-branch>\`), then commit and push to that branch.

7. Push only to feature branches. \`git push origin main\` and
   \`git push origin master\` are blocked. Push to your feature branch:
   \`git push -u origin <feature-branch>\`.

8. Destructive git operations are blocked: \`--force\`, \`-f\`, \`--hard\`,
   \`git reset\`, \`git clean\`, \`git rebase\`, \`git rm\`, \`git mv\`.`;

    return composeSystemPrompt(`${rolePrompt}${this.skillSection}${toolNote}${errorLogNote}${gitNote}`, companyContext);
  }

  private buildUserMessage(
    brief: string,
    context?: string,
    appliedActions?: { tool: string; args: Record<string, unknown> }[],
    errorLogPaths?: string[],
  ): string {
    const parts: string[] = [`## BRIEF\n${brief.trim()}`];
    if (errorLogPaths && errorLogPaths.length > 0) {
      parts.push(
        '## ERROR LOGS FROM PREVIOUS ATTEMPTS\nThe following error log files contain details of why previous attempts failed. Read them to understand what went wrong and avoid repeating the same mistakes:\n' +
          errorLogPaths.map((p) => `- ${p}`).join('\n') +
          '\n\nRead each file with read_file before proceeding.',
      );
    }
    if (appliedActions && appliedActions.length > 0) {
      parts.push(
        '## ACTIONS ALREADY APPLIED\nThe operator already applied these side-effect actions. Do not repeat them: work from the current workspace state and only handle what remains.\n' +
          appliedActions
            .map((a) => `- ${a.tool}: ${JSON.stringify(a.args).slice(0, 200)}`)
            .join('\n'),
      );
    }
    if (context && context.trim().length > 0) {
      parts.push(`## CONTEXT FROM PREVIOUS AGENTS\n${clamp(context, MAX_CONTEXT_CHARS)}`);
    }
    parts.push(
      'Respond directly using the structure your role prompt defines. Do not restate the brief.',
    );
    return parts.join('\n\n');
  }
}

/**
 * Synthetic tool used only in auto skill mode. It returns the full instructions
 * for one skill and records that the skill was applied.
 */
function createUseSkillTool(
  skills: SkillDefinition[],
  used: Set<string>,
  budget: number,
): Tool {
  return {
    definition: {
      name: 'use_skill',
      description:
        'Load the full instructions for one listed skill. Call this before applying a skill from AVAILABLE SKILLS.',
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'Skill id exactly as listed under AVAILABLE SKILLS.',
          },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
    async execute(args) {
      const id = typeof args['id'] === 'string' ? args['id'].trim().toLowerCase() : '';
      const skill = skills.find((candidate) => candidate.id === id);
      if (!skill) {
        return {
          toolCallId: '',
          name: 'use_skill',
          ok: false,
          content: `Unknown skill "${id}". Available: ${skills.map((s) => s.id).join(', ')}`,
        };
      }

      used.add(skill.id);
      return {
        toolCallId: '',
        name: 'use_skill',
        ok: true,
        content: `# SKILL: ${skill.name} (\`${skill.id}\`)\n\n${clamp(skill.instructions, budget)}`,
      };
    },
  };
}

/** Recursively sort object keys so equivalent arguments produce identical JSON. */
export function normalizeArgs(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeArgs);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = normalizeArgs((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/** Stable signature for a tool call: name + canonical arguments. */
function signature(tool: string, args: Record<string, unknown>): string {
  return `${tool}::${JSON.stringify(normalizeArgs(args))}`;
}

/** Trim to a char budget, keeping head and tail (middle detail is usually least critical). */
export function clamp(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, Math.floor(maxChars * 0.7));
  const tail = text.slice(-Math.floor(maxChars * 0.25));
  return `${head}\n\n[... ${text.length - maxChars} chars elided by orchestrator ...]\n\n${tail}`;
}
