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
}

export interface AgentDeps {
  company: CompanyConfig;
  factory: ProviderFactory;
  runtime: RuntimeConfig;
  logger: Logger;
  tools: Map<string, Tool>;
  /** Optional hook used by the CLI to stream file changes as diffs. */
  onFileChange?: (event: FileChangeEvent) => void;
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
  private pendingApproval: PendingApproval | null = null;
  /** Side-effect actions already applied (carried from a previous invocation or applied earlier in this one). */
  private appliedActions: { tool: string; args: Record<string, unknown> }[] = [];
  private appliedSignatures = new Set<string>();

  constructor(role: RoleConfig, deps: AgentDeps) {
    this.role = role;
    this.deps = deps;
    this.logger = deps.logger.child(role.id);
    this.tools = this.resolveTools(role.tools);

    const skillSetup = this.prepareSkills();
    this.tools.push(...skillSetup.extraTools);
    this.skillSection = skillSetup.section;
    this.systemPrompt = this.buildSystemPrompt();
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
      userText(this.buildUserMessage(input.brief, input.context, input.appliedActions)),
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
    };

    const blocks: ConversationMessage['content'] = [];

    for (const call of calls) {
      const tool = this.tools.find((t) => t.definition.name === call.name);
      if (!tool) {
        const message = `Unknown tool "${call.name}". Available: ${this.tools.map((t) => t.definition.name).join(', ')}`;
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

      const result = await executeTool(tool, call.id, call.arguments, ctx);
      const content = clamp(result.content, MAX_TOOL_RESULT_CHARS);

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
            .join('\n')}\nUse tools to inspect reality before asserting it. Paths are workspace-relative. IMPORTANT: This project has "type": "module" in package.json, so all .js files are ES modules. Use import/export syntax, NOT require(). If you need CommonJS, rename the file to .cjs. Before running any file with node, ALWAYS verify it exists first using read_file or list_dir. Always include the full file extension (e.g. node add.js, NOT node add). Check workspace contents before executing commands. If the task requires a feature, library, API, or fact you do not know or are unsure about, you MUST search the web first using web_search and then web_fetch to read the official documentation or current reference. Do not guess versions, syntax, or behavior. Always verify against real sources before writing code. After writing code, you MUST test it using available tools (run_command, node, tsc, etc.) and verify it works correctly. If there is any error, fix it immediately and test again. Do not stop until the code runs without errors or you have genuinely exhausted all reasonable fixes.`
        : '\n\n# TOOLS AVAILABLE TO YOU\nNone. You reason and write only; you cannot read files or run commands.';

    return composeSystemPrompt(`${rolePrompt}${this.skillSection}${toolNote}`, companyContext);
  }

  private buildUserMessage(
    brief: string,
    context?: string,
    appliedActions?: { tool: string; args: Record<string, unknown> }[],
  ): string {
    const parts: string[] = [`## BRIEF\n${brief.trim()}`];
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
