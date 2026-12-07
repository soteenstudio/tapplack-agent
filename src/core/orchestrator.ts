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
 * Workflow engine.
 *
 *   single (default) ──▶ one configurable agent owns the task end to end
 *
 *   multi (opt-in)   ──▶ workflowOrder[0] ──▶ workflowOrder[1] ──▶ …
 *                                        └──▶ optional finalAgent
 *
 * Design notes:
 *  - Agent ids, prompts, providers, tools, budgets, and order come from the
 *    global config. Nothing here assumes a CEO/CTO/Engineer/QA org chart.
 *  - Context passed forward is trimmed per agent with an explicit budget so a
 *    single stage cannot blow the run's token ceiling.
 *  - A run is checkpointed after every stage, so a crash (or a dead free tier)
 *    does not lose completed work.
 *  - In multi mode the first stage may stop the pipeline early by emitting
 *    `ACTION: answer` or `ACTION: clarify`. A custom first agent that emits no
 *    such line defaults to `build`, i.e. the pipeline keeps going.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Agent, clamp } from './agent.js';
import type { AgentRunRecord } from './agent.js';
import { createToolRegistry } from '../tools/index.js';
import { ProviderFactory } from '../providers/provider.factory.js';
import { extractJson } from '../utils/json.js';
import { ProviderChainError } from '../utils/errors.js';
import { createDelegateTool, WriteMutex } from './delegation.js';
import type { DelegateHandler } from './delegation.js';
import { createAskUserTool } from './intervention.js';
import { LearningStore } from './learning.js';
import { createSkill } from '../skills/create.js';
import { classifyIntent } from './intent.js';
import type {
  AgentMode,
  CompanyConfig,
  FileChangeEvent,
  PendingApproval,
  RoleConfig,
  RoleId,
  RuntimeConfig,
  Tool,
} from '../types.js';
import type { Logger } from '../utils/logger.js';

export interface OrchestratorOptions {
  config: CompanyConfig;
  logger: Logger;
  tools?: Map<string, Tool>;
  /** Injectable for tests; defaults to the real provider factory. */
  factory?: ProviderFactory;
  /** Optional CLI hook: stream file mutations as soon as a tool applies them. */
  onFileChange?: (event: FileChangeEvent) => void;
  /** Optional CLI hook: stream live command output into the TUI. */
  onToolOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  /** Directory where error log files are written. */
  errorLogsDir?: string;
  /** v0.2026.2: how the CLI presents a bounded question to the operator. */
  askUser?: (question: string, options: string[]) => Promise<string>;
}

export interface StageResult {
  role: RoleId;
  title: string;
  record: AgentRunRecord;
  /** Set when the stage was skipped by a condition, not by failure. */
  skipped?: string;
}

export interface RunReport {
  runId: string;
  task: string;
  mode: AgentMode;
  startedAt: string;
  finishedAt: string;
  stages: StageResult[];
  finalReport: string;
  totals: {
    agentCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    latencyMs: number;
  };
  /** Failures that were caught and degraded rather than aborting the run. */
  incidents: string[];
  artifactsDir: string;
  reportPath: string;
  /** Set when the last executed stage stopped on a pending human apply. */
  pendingApproval: PendingApproval | null;
  /** Paths to temp files containing error logs from failed attempts. */
  errorLogPaths: string[];
  /** v0.2026.2 observability. */
  subagentCalls?: number;
  skillsCreated?: string[];
  interventions?: number;
}

/* -------------------------------------------------------------------------- */
/* Budgets                                                                    */
/* -------------------------------------------------------------------------- */

const DEFAULT_CONTEXT_BUDGET = 20_000;
const DEFAULT_TOKEN_BUDGET = 60_000;

/** Character budgets per handoff for built-in agents; override per agent. */
const BUILT_IN_CONTEXT_BUDGETS: Record<string, number> = {
  assistant: 24_000,
  ceo: 12_000,
  researcher: 10_000,
  cto: 20_000,
  senior_engineer: 26_000,
  qa_reviewer: 22_000,
};

const BUILT_IN_TOKEN_BUDGETS: Record<string, number> = {
  assistant: 120_000,
  ceo: 40_000,
  researcher: 30_000,
  cto: 60_000,
  senior_engineer: 100_000,
  qa_reviewer: 50_000,
};

function contextBudgetFor(role: RoleConfig): number {
  return role.contextBudget ?? BUILT_IN_CONTEXT_BUDGETS[role.id] ?? DEFAULT_CONTEXT_BUDGET;
}

function tokenBudgetFor(role: RoleConfig): number {
  return role.tokenBudget ?? BUILT_IN_TOKEN_BUDGETS[role.id] ?? DEFAULT_TOKEN_BUDGET;
}

/* -------------------------------------------------------------------------- */
/* Orchestrator                                                               */
/* -------------------------------------------------------------------------- */

type InvokeAgent = (
  roleId: RoleId,
  brief: string,
  context: string | undefined,
  signal: AbortSignal,
  errorLogPaths?: string[],
) => Promise<AgentRunRecord>;

type PushStage = (stage: StageResult) => Promise<void>;

export class Orchestrator {
  private readonly config: CompanyConfig;
  private readonly runtime: RuntimeConfig;
  private readonly logger: Logger;
  private readonly factory: ProviderFactory;
  private readonly tools: Map<string, Tool>;
  private readonly onFileChange: ((event: FileChangeEvent) => void) | undefined;
  private readonly onToolOutput: ((stream: 'stdout' | 'stderr', chunk: string) => void) | undefined;
  private readonly errorLogsDir: string | undefined;
  private readonly askUser: ((question: string, options: string[]) => Promise<string>) | undefined;
  /** Shared write lock used by agents, subagents and human apply. */
  readonly writeMutex = new WriteMutex();

  constructor(options: OrchestratorOptions) {
    this.config = options.config;
    this.runtime = options.config.runtime;
    this.logger = options.logger;
    this.factory = options.factory ?? new ProviderFactory(options.config);
    this.tools = options.tools ?? createToolRegistry(this.runtime.allowNetworkTools);
    this.onFileChange = options.onFileChange;
    this.onToolOutput = options.onToolOutput;
    this.errorLogsDir = options.errorLogsDir;
    this.askUser = options.askUser;
  }

  /** Entry point: run the configured workflow for a task and return the report. */
  async run(
    task: string,
    externalSignal?: AbortSignal,
    priorContext?: string,
    appliedActions?: { tool: string; args: Record<string, unknown> }[],
  ): Promise<RunReport> {
    const runId = makeRunId();
    const startedAt = new Date().toISOString();
    const artifactsDir = join(this.runtime.runsDir, runId);
    await mkdir(artifactsDir, { recursive: true });

    this.logger.info(`run ${runId} started`, {
      mode: this.config.mode,
      taskChars: task.length,
    });
    this.logProviders();

    const stages: StageResult[] = [];
    const incidents: string[] = [];
    let agentCalls = 0;
    let subagentCalls = 0;
    let questions = 0;
    const skillsCreated: string[] = [];

    // Caps shared by every stage; a leaked loop in one agent cannot starve the rest.
    const callCap = this.runtime.maxAgentCallsPerRun;
    const features = this.config.features;

    // v0.2026.2: local learning survives across runs on this device and decays
    // with age so an early wrong pattern does not become a permanent rule.
    const learning = new LearningStore(features.learning);
    learning.load();
    const learningContext = learning.context();
    const skillsDir = join(homedir(), '.tapplack', 'skills');

    const intent = classifyIntent(task).kind;
    const simpleIntent = ['chat', 'meta', 'question', 'vague'].includes(intent);
    const delegationAllowed =
      features.delegation.enabled && !(features.delegation.skipSimple && simpleIntent);

    const registry: Record<string, import('../types.js').SkillDefinition> = {
      ...this.config.skills,
    };

    const takeCall = (): boolean => {
      if (subagentCalls >= features.delegation.maxCalls) return false;
      subagentCalls += 1;
      return true;
    };
    const takeQuestion = (): boolean => {
      if (questions >= features.intervention.maxQuestions) return false;
      questions += 1;
      return true;
    };

    const invokeAtDepth = async (
      roleId: RoleId,
      brief: string,
      context: string | undefined,
      signal: AbortSignal,
      depth: number,
      errorLogPaths?: string[],
    ): Promise<AgentRunRecord> => {
      if (agentCalls >= callCap) {
        throw new Error(`Agent call cap reached (${callCap}); refusing further delegation`);
      }
      agentCalls += 1;

      const role = this.requireRole(roleId);
      const stageLogger = this.logger.child(depth > 0 ? `sub:${roleId}` : roleId);
      stageLogger.info(`stage start - ${role.title}${depth > 0 ? ` (depth ${depth})` : ''}`);

      const extraTools: Tool[] = [];

      if (features.skillCreation.enabled && role.tools.length > 0) {
        extraTools.push({
          definition: {
            name: 'create_skill',
            description:
              'Write a new reusable skill after verifying it is not a duplicate. Prefer narrow, well-described skills; never promote a one-off case into a general rule.',
            parameters: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                instructions: { type: 'string' },
              },
              required: ['name', 'description', 'instructions'],
            },
          },
          async execute(args) {
            const toolCallId =
              typeof args['toolCallId'] === 'string' ? args['toolCallId'] : 'create_skill';
            const result = createSkill(
              {
                name: typeof args['name'] === 'string' ? args['name'] : '',
                description: typeof args['description'] === 'string' ? args['description'] : '',
                instructions: typeof args['instructions'] === 'string' ? args['instructions'] : '',
              },
              registry,
              skillsDir,
              features.skillCreation,
            );
            if (result.ok && result.id && result.skill) {
              skillsCreated.push(result.id);
              registry[result.id] = result.skill;
              stageLogger.success(`skill created - ${result.id}`);
            }
            return { toolCallId, name: 'create_skill', ok: result.ok, content: result.message };
          },
        });
      }

      if (delegationAllowed && role.tools.length > 0 && depth < features.delegation.maxDepth) {
        const delegateHandler: DelegateHandler = async (request, childCtx, childDepth) => {
          const childBrief = request.context
            ? `${request.context}\n\n## TASK\n${request.task}`
            : request.task;
          const record = await invokeAtDepth(
            request.agentId,
            childBrief,
            learningContext || undefined,
            childCtx.signal,
            childDepth,
          );
          stageLogger.info(`subagent finished - ${request.agentId} (depth ${childDepth})`);
          await this.writeMutex.run(() =>
            writeFile(
              join(artifactsDir, `sub-${childDepth}-${request.agentId}.md`),
              renderStage({ role: record.role, title: record.title, record }),
              'utf8',
            ),
          );
          return {
            ok: record.finishReason !== 'approval_pending',
            text: record.output,
          };
        };
        extraTools.push(
          createDelegateTool({ settings: features.delegation, handler: delegateHandler, takeCall }),
        );
      }

      const ask =
        this.askUser ??
        (async () => features.intervention.defaultAnswer);
      extraTools.push(
        createAskUserTool({ settings: features.intervention, ask, takeQuestion }),
      );

      const agent = new Agent(role, {
        company: this.config,
        factory: this.factory,
        runtime: this.runtime,
        logger: this.logger,
        tools: this.tools,
        ...(this.onFileChange ? { onFileChange: this.onFileChange } : {}),
        ...(this.onToolOutput ? { onToolOutput: this.onToolOutput } : {}),
        ...(this.errorLogsDir ? { errorLogsDir: this.errorLogsDir } : {}),
        extraTools,
        featureContext: {
          depth,
          callBudget: features.delegation.maxCalls - subagentCalls,
          writeMutex: this.writeMutex,
          askUser: this.askUser,
        },
      });

      const mergedContext = [context, learningContext].filter(Boolean).join('\n\n');
      return agent.invoke({
        brief,
        ...(mergedContext ? { context: mergedContext } : {}),
        ...(appliedActions && appliedActions.length > 0 ? { appliedActions } : {}),
        ...(errorLogPaths && errorLogPaths.length > 0 ? { errorLogPaths } : {}),
        signal,
        tokenBudget: tokenBudgetFor(role),
      });
    };

    const invokeAgent: InvokeAgent = (roleId, brief, context, signal, errorLogPaths) =>
      invokeAtDepth(roleId, brief, context, signal, 0, errorLogPaths);

    const checkpoint = async (stage: StageResult): Promise<void> => {
      await this.writeMutex.run(async () => {
        await writeFile(
          join(artifactsDir, `${String(stages.length).padStart(2, '0')}-${stage.role}.md`),
          renderStage(stage),
          'utf8',
        );
        await writeFile(
          join(artifactsDir, `${String(stages.length).padStart(2, '0')}-${stage.role}.json`),
          JSON.stringify(stage, null, 2),
          'utf8',
        );
      });
    };

    const pushStage: PushStage = async (stage) => {
      stages.push(stage);
      await checkpoint(stage);
    };

    const controller = new AbortController();
    const onExternalAbort = (): void => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const errorLogPaths: string[] = [];
    let finalReport = '';
    try {
      finalReport =
        this.config.mode === 'single'
          ? await this.runSingle(task, controller.signal, invokeAgent, pushStage, priorContext, errorLogPaths)
          : await this.runMulti(task, controller.signal, invokeAgent, pushStage, stages, incidents, priorContext, errorLogPaths);
    } catch (error) {
      // Partial run: keep what we have, report the failure honestly.
      const incident = describeFailure('orchestrator', error);
      incidents.push(incident);
      this.logger.error(
        incident,
        error instanceof ProviderChainError ? { failures: error.failures.length } : undefined,
      );
      finalReport = `# RUN ABORTED\n\n${incident}\n\nCompleted stages: ${stages.length}. Artifacts in ${artifactsDir}.`;
    } finally {
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }

    const lastStage = [...stages].reverse().find((stage) => !stage.skipped);
    const pendingApproval = lastStage?.record.pendingApproval ?? null;
    if (pendingApproval) {
      finalReport = [
        '# PENDING HUMAN APPLYMENT',
        '',
        `Agent ${pendingApproval.agentId} wants to run \`${pendingApproval.tool}\`.`,
        `Args: ${JSON.stringify(pendingApproval.args)}`,
        '',
        pendingApproval.reason,
        '',
        'A human was asked to auto-apply or apply this action manually.',
      ].join('\n');
    }

    // Only successful runs teach the local store. Failed or blocked runs would
    // otherwise teach the agent to repeat the same mistake.
    if (
      features.learning.enabled &&
      !pendingApproval &&
      incidents.length === 0 &&
      lastStage?.record.output
    ) {
      learning.observe(task, lastStage.record.output, lastStage.role || this.config.singleAgent);
    }

    const finishedAt = new Date().toISOString();
    const totals = stages.reduce(
      (acc, s) => ({
        agentCalls: acc.agentCalls + (s.skipped ? 0 : 1),
        inputTokens: acc.inputTokens + s.record.inputTokens,
        outputTokens: acc.outputTokens + s.record.outputTokens,
        totalTokens: acc.totalTokens + s.record.totalTokens,
        latencyMs: acc.latencyMs + s.record.latencyMs,
      }),
      { agentCalls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, latencyMs: 0 },
    );

    const reportPath = join(artifactsDir, 'FINAL.md');
    const report: RunReport = {
      runId,
      task,
      mode: this.config.mode,
      startedAt,
      finishedAt,
      stages,
      finalReport,
      totals,
      incidents,
      artifactsDir,
      reportPath,
      pendingApproval,
      errorLogPaths,
      subagentCalls,
      skillsCreated,
      interventions: questions,
    };

    await this.writeMutex.run(async () => {
      await writeFile(reportPath, renderReport(report), 'utf8');
      await writeFile(join(artifactsDir, 'run.json'), JSON.stringify(report, null, 2), 'utf8');
    });

    this.logger.success(`run ${runId} finished`, totals);
    return report;
  }

  /* ------------------------------------------------------------------------ */
  /* Modes                                                                    */
  /* ------------------------------------------------------------------------ */

  private async runSingle(
    task: string,
    signal: AbortSignal,
    invoke: InvokeAgent,
    push: PushStage,
    priorContext?: string,
    errorLogPaths: string[] = [],
  ): Promise<string> {
    const roleId = this.config.singleAgent;
    const role = this.requireRole(roleId);
    const maxRetries = this.runtime.maxTaskRetries ?? 3;

    let record: AgentRunRecord | null = null;
    let attempts = 0;

    while (attempts <= maxRetries) {
      attempts += 1;

      const brief = errorLogPaths.length > 0
        ? `${this.singleBrief(task, priorContext)}\n\n## RETRY ATTEMPT ${attempts}/${maxRetries + 1}\nPrevious attempts failed. Error log files from previous attempts:\n${errorLogPaths.map((p) => `- ${p}`).join('\n')}\nRead each file to understand what went wrong and fix the issues.`
        : this.singleBrief(task, priorContext);

      try {
        record = await invoke(roleId, brief, undefined, signal, errorLogPaths);
      } catch (error) {
        const incident = describeFailure(roleId, error);
        // Persist every thrown attempt to a temp log and feed its path into the
        // next retry so the agent can read the root cause instead of the task
        // dying silently.
        const logPath = await this.writeOrchestratorErrorLog(roleId, String(error));
        if (logPath) errorLogPaths.push(logPath);
        this.logger.warn(
          `${roleId} attempt ${attempts} failed: ${incident}${logPath ? ` (log: ${logPath})` : ''}`,
        );
        if (attempts > maxRetries) {
          break;
        }
        continue;
      }

      // Agent can explicitly abort when it knows it cannot continue.
      const status = parseTaskStatus(record.output);
      if (status === 'aborted') {
        record.finishReason = 'aborted';
        this.logger.info(`${roleId} aborted the task`);
        await push({ role: roleId, title: role.title, record });
        return record.output;
      }

      // If successful, push and return.
      if (record.finishReason !== 'error') {
        await push({ role: roleId, title: role.title, record });
        return record.output;
      }

      // Record has error finishReason - collect error log path and retry.
      if (record.errorLogPath) {
        errorLogPaths.push(record.errorLogPath);
      }
      this.logger.warn(`${roleId} attempt ${attempts} finished with error; retrying...`);

      if (attempts > maxRetries) {
        break;
      }
    }

    // All retries exhausted - push the last record (or empty if none)
    if (record) {
      await push({ role: roleId, title: role.title, record });
    } else {
      await push({
        role: roleId,
        title: role.title,
        record: emptyRecord(roleId, this.config),
        skipped: `Failed after ${maxRetries + 1} attempts`,
      });
    }
    return record?.output ?? '';
  }

  /** Write an orchestrator-level error (e.g. invoke threw) to a temp file; returns its path. */
  private async writeOrchestratorErrorLog(roleId: RoleId, error: string): Promise<string | null> {
    try {
      const { mkdtemp, writeFile } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const { join } = await import('node:path');
      const dir = await mkdtemp(join(tmpdir(), 'tapplack-orchestrator-errors-'));
      const fileName = `${roleId}-${Date.now()}.log`;
      const filePath = join(dir, fileName);
      await writeFile(filePath, error, 'utf8');
      return filePath;
    } catch {
      // Best effort; if we can't write the log, just skip.
      return null;
    }
  }

  private async runMulti(
    task: string,
    signal: AbortSignal,
    invoke: InvokeAgent,
    push: PushStage,
    stages: StageResult[],
    incidents: string[],
    priorContext?: string,
    errorLogPaths: string[] = [],
  ): Promise<string> {
    let plan: CeoPlan | null = null;
    let firstOutput = '';
    const maxRetries = this.runtime.maxTaskRetries ?? 3;

    for (const [index, roleId] of this.config.workflowOrder.entries()) {
      const role = this.config.roles[roleId];
      if (!role || role.enabled === false) continue;

      // Preserve the classic conditional researcher: it only runs when the
      // planning stage declared an external unknown.
      if (roleId === 'researcher' && plan && !plan.needsResearch) {
        stages.push({
          role: roleId,
          title: role.title,
          record: emptyRecord(roleId, this.config),
          skipped: 'the planning stage declared no external unknown to resolve',
        });
        this.logger.info('researcher skipped - no external unknown declared');
        continue;
      }

      let record: AgentRunRecord | null = null;
      let stageAttempts = 0;

      while (stageAttempts <= maxRetries) {
        stageAttempts += 1;

        const retrySection =
          errorLogPaths.length > 0
            ? `\n\n## RETRY ATTEMPT ${stageAttempts}/${maxRetries + 1}\nPrevious attempts for this stage failed. Error log files:\n${errorLogPaths.map((p) => `- ${p}`).join('\n')}\nRead each file to understand what went wrong and fix the issues.`
            : '';

        const brief = this.multiBrief(roleId, index, task, plan, stages, priorContext) + retrySection;
        const context = index === 0 ? undefined : this.collectContext(stages, role);

        try {
          record = await invoke(roleId, brief, context, signal, errorLogPaths);
        } catch (error) {
          const incident = describeFailure(roleId, error);
          // Persist the thrown attempt and make the log path available to the
          // next retry instead of aborting the stage silently.
          const logPath = await this.writeOrchestratorErrorLog(roleId, String(error));
          if (logPath) errorLogPaths.push(logPath);
          incidents.push(logPath ? `${incident} (log: ${logPath})` : incident);
          this.logger.warn(
            `${roleId} attempt ${stageAttempts} threw: ${incident}${logPath ? ` (log: ${logPath})` : ''}`,
          );
          if (stageAttempts > maxRetries) {
            stages.push({
              role: roleId,
              title: role.title,
              record: emptyRecord(roleId, this.config),
              skipped: `Failed after ${maxRetries + 1} attempts: ${incident}${logPath ? ` (log: ${logPath})` : ''}`,
            });
            break;
          }
          continue;
        }

        // Agent can explicitly abort when it knows it cannot continue.
        const status = parseTaskStatus(record.output);
        if (status === 'aborted') {
          record.finishReason = 'aborted';
          this.logger.info(`${roleId} aborted the task`);
        }

        await push({ role: roleId, title: role.title, record });

        // A blocked side effect pauses the whole pipeline.
        if (record.pendingApproval) {
          this.logger.info(`${roleId} stopped on a pending human action; pausing pipeline`);
          return record.output;
        }

        if (status === 'aborted') {
          this.logger.info(`Pipeline stopped because ${roleId} aborted the task`);
          return record.output;
        }

        // If successful, proceed to next stage.
        if (record.finishReason !== 'error') {
          if (record.errorLogPath) {
            errorLogPaths.push(record.errorLogPath);
          }
          break;
        }

        // Record has error finishReason - collect error log path and retry.
        if (record.errorLogPath) {
          errorLogPaths.push(record.errorLogPath);
        }
        this.logger.warn(`${roleId} attempt ${stageAttempts} finished with error; retrying...`);

        if (stageAttempts > maxRetries) {
          stages.push({
            role: roleId,
            title: role.title,
            record,
            skipped: `Failed after ${maxRetries + 1} attempts`,
          });
          break;
        }
      }

      if (!record) continue;

      if (index === 0) {
        firstOutput = record.output;
        plan = parseCeoPlan(record.output);
        if (plan.action !== 'build') {
          this.logger.info(`first stage chose ACTION: ${plan.action}; stopping pipeline`);
          return firstOutput;
        }
      }

      if (record.finishReason === 'aborted' || record.finishReason === 'error') {
        this.logger.info(`Pipeline stopping because ${roleId} finished with ${record.finishReason}`);
        return record.output;
      }
    }

    const finalId = this.config.finalAgent;
    if (finalId) {
      const finalRole = this.config.roles[finalId];
      if (finalRole && finalRole.enabled !== false) {
        let finalRecord: AgentRunRecord | null = null;
        let finalAttempts = 0;

        while (finalAttempts <= maxRetries) {
          finalAttempts += 1;
          const retrySection =
            errorLogPaths.length > 0
              ? `\n\n## RETRY ATTEMPT ${finalAttempts}/${maxRetries + 1}\nPrevious attempts failed. Error logs:\n${errorLogPaths.map((p) => `- ${p}`).join('\n')}`
              : '';

          try {
            finalRecord = await invoke(
              finalId,
              this.finalBrief(finalRole) + retrySection,
              this.collectContext(stages, finalRole),
              signal,
              errorLogPaths,
            );
            break;
          } catch (error) {
            const incident = describeFailure(finalId, error);
            // Persist the final-agent failure to a temp log and pass its path to
            // the next retry so it can be evaluated rather than lost.
            const logPath = await this.writeOrchestratorErrorLog(finalId, String(error));
            if (logPath) errorLogPaths.push(logPath);
            incidents.push(logPath ? `${incident} (log: ${logPath})` : incident);
            this.logger.warn(
              `${finalId} final attempt ${finalAttempts} threw: ${incident}${logPath ? ` (log: ${logPath})` : ''}`,
            );
            if (finalAttempts > maxRetries) break;
          }
        }

        if (finalRecord) {
          await push({ role: finalId, title: `${finalRole.title} (final)`, record: finalRecord });
          return finalRecord.output;
        }
      }
    }

    const last = [...stages].reverse().find((stage) => !stage.skipped);
    return last?.record.output ?? firstOutput;
  }

  /* ------------------------------------------------------------------------ */
  /* Briefs                                                                   */
  /* ------------------------------------------------------------------------ */

  private singleBrief(task: string, context?: string): string {
    const parts = [
      'You are the single agent handling this task end to end. Do not delegate.',
      `TASK:\n${task}`,
      'Decide whether the user needs a direct answer, one clarifying question, or real work.',
      'Use your tools when the task requires reading or changing the workspace, and verify the result before reporting.',
      'If the task requires a feature, library, API, or fact you do not know or are unsure about, you MUST search the web first using `web_search` and then `web_fetch` to read the official documentation or current reference. Do not guess versions, syntax, or behavior. Always verify against real sources before writing code.',
      'After writing code, you MUST test it using available tools (run_command, node, tsc, etc.) and verify it works correctly. If there is any error, fix it immediately and test again. Do not stop until the code runs without errors or you have genuinely exhausted all reasonable fixes.',
      'Before reporting failure, try at least two different approaches (for example a different command, reading related files first, or writing a simpler version). Only emit `TASK STATUS: aborted` followed by a short reason if you have genuinely exhausted reasonable alternatives and cannot proceed. Do not keep retrying the exact same failing action.',
    ];
    if (context) {
      parts.push(`PRIOR CONTEXT FROM EARLIER IN THIS SESSION:\n${context}\n\nKeep continuity with it; do not restate it verbatim.`);
    }
    return parts.join('\n\n');
  }

  private multiBrief(
    roleId: RoleId,
    index: number,
    task: string,
    plan: CeoPlan | null,
    stages: StageResult[],
    priorContext?: string,
  ): string {
    if (index === 0) {
      if (roleId === 'ceo') return this.ceoBrief(task, priorContext);
      const brief = [
        'You are the first agent in a multi-agent pipeline.',
        `TASK:\n${task}`,
        'Produce the work product your role defines. If you emit a line `ACTION: answer` or `ACTION: clarify`, the pipeline stops after you.',
        'If the task requires a feature, library, API, or fact you do not know or are unsure about, you MUST search the web first using `web_search` and then `web_fetch` to read the official documentation or current reference. Do not guess versions, syntax, or behavior. Always verify against real sources before writing code.',
        'After writing code, you MUST test it using available tools (run_command, node, tsc, etc.) and verify it works correctly. If there is any error, fix it immediately and test again. Do not stop until the code runs without errors or you have genuinely exhausted all reasonable fixes.',
        'Before reporting failure, try at least two different approaches. Only emit `TASK STATUS: aborted` followed by a short reason if you have genuinely exhausted reasonable alternatives.',
      ].join('\n\n');
      return priorContext ? `${brief}\n\nPRIOR CONTEXT FROM EARLIER IN THIS SESSION:\n${priorContext}` : brief;
    }

    switch (roleId) {
      case 'researcher':
        return plan?.researchBrief ?? this.genericStageBrief(roleId);
      case 'cto':
        return plan?.engineeringBrief ?? this.genericStageBrief(roleId);
      case 'senior_engineer':
        return plan
          ? buildEngineerBrief(plan, this.latestOutput(stages, 'cto'))
          : this.genericStageBrief(roleId);
      case 'qa_reviewer':
        return this.qaBrief();
      default:
        return this.genericStageBrief(roleId);
    }
  }

  private genericStageBrief(roleId: RoleId): string {
    return [
      `You are the "${roleId}" stage in a multi-agent workflow.`,
      'Do your part using the context from the previous stages. Use your tools when the task requires reading or changing the workspace.',
      'Produce your work product in the structure your role prompt defines. Do not restate the task.',
      'If the task requires a feature, library, API, or fact you do not know or are unsure about, you MUST search the web first using `web_search` and then `web_fetch` to read the official documentation or current reference. Do not guess versions, syntax, or behavior. Always verify against real sources before writing code.',
      'After writing code, you MUST test it using available tools (run_command, node, tsc, etc.) and verify it works correctly. If there is any error, fix it immediately and test again. Do not stop until the code runs without errors or you have genuinely exhausted all reasonable fixes.',
      'Before reporting failure, try at least two different approaches. Only emit `TASK STATUS: aborted` followed by a short reason if you have genuinely exhausted reasonable alternatives.',
    ].join('\n');
  }

  private ceoBrief(task: string, priorContext?: string): string {
    const priorSection = priorContext
      ? `\n\nPRIOR CONTEXT FROM EARLIER IN THIS SESSION:\n${priorContext}\n\nKeep continuity with it; do not restate it verbatim.`
      : '';
    return [
      `TASK FROM THE BOARD:\n${task}`,
      '',
      'First decide what the board actually needs. Emit exactly one machine-readable line:',
      '`ACTION: build` for real work that must be produced,',
      '`ACTION: answer` when this is a question you can answer from the task text,',
      '`ACTION: clarify` when the request is too vague to act on without guessing.',
      'If ACTION is answer or clarify, stop after the decision and reply; do not invent work.',
      '',
      'For ACTION: build, produce the plan. In DELEGATION, the next engineering stage must receive a concrete brief.',
      'Set the Researcher to work ONLY if the plan depends on a fact you cannot verify from',
      'the task text itself. End DELEGATION with one machine-readable line exactly in this form:',
      '`RESEARCH: yes` or `RESEARCH: no`',
      'followed by `RESEARCH-Q: <the single question to resolve>` when yes.',
      priorSection,
    ].join('\n');
  }

  private qaBrief(): string {
    return [
      'Audit the delivered artifact against the success criteria and the preceding plan.',
      'Read the actual files in the workspace and run the actual verification commands. Do not trust the log.',
      'Workspace contents are the ground truth.',
    ].join(' ');
  }

  private finalBrief(role: RoleConfig): string {
    if (role.id === 'ceo') return this.boardFinalBrief();
    return [
      'All workflow stages are complete. Write the final response for the user.',
      'Summarize what was delivered, where it is, what was verified, and any open issues.',
      'Do not start new work. Do not invent results.',
      'Use the output structure your role prompt defines.',
    ].join('\n');
  }

  private boardFinalBrief(): string {
    return [
      'The company has completed the work. Write the final board report.',
      'Use these sections exactly:',
      '### WHAT SHIPPED',
      '### EVIDENCE',
      '### COST',
      '### OPEN ISSUES',
      '### NEXT',
      'Be blunt. If QA returned FAIL, say so in the first line of WHAT SHIPPED and state the gap.',
      'Do not add praise or filler. The board reads only this report.',
    ].join('\n');
  }

  /* ------------------------------------------------------------------------ */
  /* Context & diagnostics                                                    */
  /* ------------------------------------------------------------------------ */

  private collectContext(stages: StageResult[], role: RoleConfig): string {
    const outputs = stages
      .filter((stage) => !stage.skipped && stage.record.output.trim().length > 0)
      .map((stage) => `## ${stage.title} (${stage.role})\n${stage.record.output}`);
    return clamp(outputs.join('\n\n'), contextBudgetFor(role));
  }

  private latestOutput(stages: StageResult[], roleId: RoleId): string {
    const stage = [...stages].reverse().find((s) => s.role === roleId && !s.skipped);
    return stage?.record.output ?? '';
  }

  private requireRole(roleId: RoleId): RoleConfig {
    const role = this.config.roles[roleId];
    if (!role) throw new Error(`Agent "${roleId}" is not defined in the config`);
    return role;
  }

  private activeAgentIds(): RoleId[] {
    const ids =
      this.config.mode === 'single'
        ? [this.config.singleAgent]
        : [
            ...this.config.workflowOrder,
            ...(this.config.finalAgent ? [this.config.finalAgent] : []),
          ];
    return [...new Set(ids)];
  }

  private logProviders(): void {
    for (const roleId of this.activeAgentIds()) {
      const role = this.config.roles[roleId];
      if (!role) continue;
      const chain = this.factory
        .describeChain([role.provider, ...role.fallback])
        .map((p) => `${p.id}${p.configured ? '' : '(no key)'}`)
        .join(' -> ');
      this.logger.debug(`routing ${roleId}: ${chain}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Plan parsing                                                               */
/* -------------------------------------------------------------------------- */

interface CeoPlan {
  /** What the first stage decided this request actually needs. */
  action: 'build' | 'answer' | 'clarify';
  needsResearch: boolean;
  researchBrief: string;
  engineeringBrief: string;
  successCriteria: string;
}

export function parseCeoPlan(output: string): CeoPlan {
  const actionLine = output.match(/ACTION\s*:\s*(build|answer|clarify)/i);
  const action = (actionLine?.[1]?.toLowerCase() ?? 'build') as CeoPlan['action'];

  const researchLine = output.match(/RESEARCH\s*:\s*(yes|no)/i);
  const needsResearch = action === 'build' && researchLine?.[1]?.toLowerCase() === 'yes';

  const questionMatch = output.match(/RESEARCH-Q\s*:\s*(.+)/i);
  const question = questionMatch?.[1]?.trim();

  const delegation = extractSection(output, 'DELEGATION');
  const successCriteria = extractSection(output, 'SUCCESS CRITERIA') || 'No explicit criteria provided by the planning agent.';

  // Prefer the JSON-ish table row for the CTO if present, else the whole delegation.
  const ctoRow = delegation
    .split('\n')
    .find((line) => /\|\s*(cto|chief technology officer)\s*\|/i.test(line));

  const engineeringBrief = [
    'The planning stage delegated the following engineering work. Produce the technical plan.',
    ctoRow ? `\nDELEGATED ROW: ${ctoRow.trim()}` : '',
    `\nFULL DELEGATION:\n${delegation || output}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    action,
    needsResearch: needsResearch && Boolean(question || delegation),
    researchBrief:
      question ??
      'Identify the external facts this plan depends on that are not stated in the task, and what would falsify each.',
    engineeringBrief,
    successCriteria,
  };
}

/** Parse `TASK STATUS: aborted` (or `complete`) from agent output. Returns null when absent. */
export function parseTaskStatus(output: string): 'aborted' | 'complete' | null {
  const match = output.match(/TASK\s*STATUS\s*:\s*(aborted|complete)/i);
  if (!match) return null;
  return match[1]?.toLowerCase() === 'aborted' ? 'aborted' : 'complete';
}

function buildEngineerBrief(plan: CeoPlan, ctoOutput: string): string {
  const tasks = extractSection(ctoOutput, 'TASK BREAKDOWN');
  return [
    'Implement the task breakdown below in the workspace using your tools.',
    'Start with T1 and work in order. Write complete files, then run each "Done when" command.',
    'If a task is blocked, implement the closest correct version and log it under DEVIATIONS.',
    '',
    `## TASKS\n${tasks || ctoOutput}`,
    '',
    `## SUCCESS CRITERIA (must hold)\n${plan.successCriteria}`,
  ].join('\n');
}

/* -------------------------------------------------------------------------- */
/* Markdown helpers                                                           */
/* -------------------------------------------------------------------------- */

/** Pull the body of a `### SECTION` block, stopping at the next heading. */
export function extractSection(markdown: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^#{2,4}\\s*${escaped}\\s*$`, 'im');
  const match = re.exec(markdown);
  if (!match) return '';

  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const nextHeading = rest.search(/^#{2,4}\s+\S/m);
  return (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function makeRunId(): string {
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}-${rand}`;
}

function emptyRecord(role: RoleId, config: CompanyConfig): AgentRunRecord {
  return {
    role,
    title: config.roles[role]?.title ?? role,
    model: '-',
    provider: '-',
    providerTrail: [],
    attempts: 0,
    latencyMs: 0,
    toolRounds: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    finishReason: 'skipped',
    tools: [],
    skills: [],
    output: '',
    pendingApproval: null,
    appliedActions: [],
  };
}

function renderStage(stage: StageResult): string {
  const { record } = stage;
  const meta = [
    `- role: ${stage.title} (${stage.role})`,
    `- provider/model: ${record.provider} / ${record.model}`,
    `- tokens: in ${record.inputTokens} · out ${record.outputTokens} · total ${record.totalTokens}`,
    `- latency: ${record.latencyMs}ms · tool rounds: ${record.toolRounds} · attempts: ${record.attempts}`,
    `- finish: ${record.finishReason}`,
    `- skills: ${record.skills.length > 0 ? record.skills.join(', ') : 'none'}`,
  ].join('\n');

  const tools =
    record.tools.length > 0
      ? `\n## TOOL TRACE\n${record.tools
          .map((t) => `- ${t.ok ? 'OK ' : 'ERR'} ${t.name} ${JSON.stringify(t.args).slice(0, 160)}`)
          .join('\n')}`
      : '';

  const skipped = stage.skipped ? `\n> SKIPPED: ${stage.skipped}` : '';
  return `# ${stage.title}\n\n${meta}${skipped}${tools}\n\n---\n\n${record.output || '(no output)'}\n`;
}

function renderReport(report: RunReport): string {
  const header = [
    `# RUN ${report.runId}`,
    '',
    `- mode: ${report.mode}`,
    `- started: ${report.startedAt}`,
    `- finished: ${report.finishedAt}`,
    `- agent calls: ${report.totals.agentCalls}`,
    `- tokens: ${report.totals.inputTokens} in / ${report.totals.outputTokens} out / ${report.totals.totalTokens} total`,
    `- wall clock (sum of stages): ${report.totals.latencyMs}ms`,
  ].join('\n');

  const stageTable = [
    '## STAGE LEDGER',
    '',
    '| # | Role | Provider | Model | Tokens | ms | Status |',
    '|---|------|----------|-------|--------|----|--------|',
    ...report.stages.map((s, i) => {
      const status = s.skipped ? 'SKIPPED' : s.record.finishReason === 'error' ? 'ERROR' : 'OK';
      return `| ${i + 1} | ${s.role} | ${s.record.provider} | ${s.record.model} | ${s.record.totalTokens} | ${s.record.latencyMs} | ${status} |`;
    }),
  ].join('\n');

  const incidents = report.incidents.length
    ? `\n## INCIDENTS\n${report.incidents.map((i) => `- ${i}`).join('\n')}\n`
    : '';

  return `${header}\n\n${stageTable}\n${incidents}\n---\n\n${report.finalReport}\n`;
}

function describeFailure(where: string, error: unknown): string {
  if (error instanceof ProviderChainError) {
    const first = error.failures[0];
    return `${where}: all providers failed (${error.failures.length} tried); first: ${first?.provider} — ${first?.error.message.slice(0, 200)}`;
  }
  return `${where}: ${error instanceof Error ? error.message : String(error)}`;
}

/** Exported for tests and diagnostics. */
export { extractJson };
