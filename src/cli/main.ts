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
 * Tapplack Agent command entrypoint.
 *
 *   tapplack                      interactive session
 *   tapplack start [task...]      one-shot task or interactive when no task
 *   tapplack config               global JSON configuration
 *   tapplack status               provider readiness
 *   tapplack doctor               runtime diagnostics
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadCompanyConfig } from '../config/company.config.js';
import { getTapplackConfigPath, loadTapplackConfig } from '../config/tapplack.config.js';
import { Orchestrator } from '../core/orchestrator.js';
import { withTimeout } from '../core/intervention.js';
import { LearningStore } from '../core/learning.js';
import { classifyIntent } from '../core/intent.js';
import { quickAnswer } from '../core/quick-answer.js';
import { ProviderFactory } from '../providers/provider.factory.js';
import { Logger } from '../utils/logger.js';
import { createToolRegistry, executeTool } from '../tools/index.js';
import { classifyCommandResult } from '../tools/command.tool.js';
import { resolveInsideWorkspace } from '../tools/safety.js';
import { configCommand, configMenu } from './config.command.js';
import { renderSkillsHelp, skillsCommand } from './skills.command.js';
import { completeSlash, nearestSlashCommand, tokenizeCommandLine } from './slash.js';
import { renderDiff, renderFileChange, summarizeAction } from './code.js';
import { TuiSession } from './tui/session.js';
import { VIEW_ORDER, type TuiLogLevel, type ViewId } from './tui/state.js';
import { KEY_HINTS } from './tui/keys.js';
import {
  renderDoctor,
  renderIntentReply,
  renderIntentTriage,
  renderProviderStatus,
  renderQuickAnswer,
  renderQuickAnswerError,
  renderRunSummary,
  renderTaskReceipt,
} from './report.js';
import {
  arrow,
  banner,
  box,
  contentWidth,
  divider,
  dot,
  formatDuration,
  formatTokens,
  keyValueLines,
  paint,
  renderHeader,
  roleBadge,
} from '../ui/theme.js';
import type { CompanyConfig, FileChangeEvent, PendingApproval, ToolContext, ToolName } from '../types.js';
import type { RunReport } from '../core/orchestrator.js';

const TAPPLACK_VERSION = '1.0.0';

/**
 * Active TUI session for the interactive REPL. Declared at module scope so the
 * shared `writeOut` helper (used by the apply/run helpers outside `repl`) can
 * route output into the viewport and be captured in the log history.
 */
let activeTui: TuiSession | null = null;

/**
 * Single output funnel. While a command/task is executing, the TUI owns the
 * screen, so output is captured into the view/log ring instead of being written
 * (which would scroll and corrupt the in-place viewport). When idle, output is
 * both shown normally and remembered for the logs page.
 */
function writeOut(text: string, level: TuiLogLevel = 'info', source = 'cli'): void {
  if (activeTui) {
    activeTui.capture(text, level, source);
    // A real TUI owns the whole screen: never write directly or the viewport
    // would be pushed out of place. The plain fallback still writes normally.
    if (activeTui.enabled) return;
  }
  stdout.write(text);
}

/** First non-empty line, trimmed and bounded — for one-line log summaries. */
function firstLine(text: string): string {
  const line = text.split('\n').find((entry) => entry.trim().length > 0) ?? '';
  return line.trim().slice(0, 200);
}

/**
 * Live command output hook shared by the orchestrator and manual apply. Feeds
 * stdout/stderr lines into the execution view and keeps its "last line" fresh.
 * No-ops when no TUI session is active (one-shot runs, pipes).
 */
function streamToolOutput(stream: 'stdout' | 'stderr', chunk: string): void {
  if (!activeTui) return;
  const lines = chunk.replace(/\r/g, '').split('\n').filter((line) => line.trim().length > 0);
  for (const line of lines) {
    activeTui.capture(line, stream === 'stderr' ? 'warn' : 'info', 'cmd');
  }
  const last = lines[lines.length - 1];
  if (last) activeTui.updateExecution({ lastLine: last.trim().slice(0, 120) });
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = normalizeArgs(argv);
  const command = args[0];

  if (!command) {
    await startCommand([]);
    return;
  }

  switch (command) {
    case 'start':
      await startCommand(args.slice(1));
      return;

    case 'config':
    case 'cfg':
      await configCommand(args.slice(1));
      return;

    case 'skills':
    case 'skill':
      skillsCommand(args.slice(1));
      return;

    case 'status':
      await statusCommand(false);
      return;

    case 'doctor':
      await statusCommand(true);
      return;

    case 'help':
    case '--help':
    case '-h':
      printHelp();
      return;

    case 'version':
    case '--version':
    case '-v':
      writeOut(`tapplack ${TAPPLACK_VERSION}\n`);
      return;

    case '--force':
      // `tapplack --force "task"` bypasses the intent gate.
      await startCommand(args);
      return;

    default:
      if (command.startsWith('-')) {
        throw new Error(`Unknown option "${command}". Run \`tapplack help\`.`);
      }
      // `tapplack "do the thing"` is treated as a one-shot task.
      await startCommand(args);
  }
}

async function startCommand(rawArgs: string[]): Promise<void> {
  const args = normalizeArgs(rawArgs);

  if (args.includes('--help') || args.includes('-h')) {
    printStartHelp();
    return;
  }

  const statusOnly = args.includes('--status');
  const doctor = args.includes('--doctor');
  const force = args.includes('--force');
  const unattended = args.includes('--unattended');
  const taskArgs = args.filter((arg) =>
    !['--status', '--doctor', '--force', '--unattended'].includes(arg),
  );
  const inlineTask = taskArgs.join(' ').trim();

  const loaded = loadTapplackConfig();
  const config = loadCompanyConfig();
  const logger = new Logger('tapplack', config.runtime.logLevel);
  const factory = new ProviderFactory(config);

  if (statusOnly || doctor) {
    printStatus(config, factory, loaded.config, loaded.path, doctor);
    return;
  }

  if (loaded.created) {
    writeOut(
      `${box(
        'WELCOME TO TAPPLACK AGENT',
        [
          `Created a global config at ${paint(loaded.path, 'bold')}`,
          '',
          `${paint('1', 'bold', 'cyan')} add a provider key   ${paint('tapplack config key gemini', 'bold')}`,
          `${paint('2', 'bold', 'cyan')} inspect config       ${paint('tapplack config show', 'bold')}`,
          `${paint('3', 'bold', 'cyan')} start working        ${paint('tapplack start "your task"', 'bold')}`,
        ],
        { tone: 'green' },
      )}\n\n`,
    );
  }

  printSessionHeader(config, factory, loaded.config.defaultProvider, loaded.path);

  await mkdir(config.runtime.workspaceDir, { recursive: true });
  await mkdir(config.runtime.runsDir, { recursive: true });

  // Create error logs directory for failed task error logs.
  const errorLogsDir = config.runtime.errorLogsDir
    ? config.runtime.errorLogsDir
    : join(config.runtime.runsDir, 'error-logs');
  await mkdir(errorLogsDir, { recursive: true });

  const orchestrator = new Orchestrator({
    config,
    logger,
    onFileChange: streamFileChange,
    onToolOutput: streamToolOutput,
    errorLogsDir,
    // A one-shot run has no interactive input channel. Bounded questions fall
    // back to the configured safe default instead of waiting for a human.
    askUser: async () => config.features.intervention.defaultAnswer,
  });

  if (inlineTask.length > 0) {
    await runTask(orchestrator, config, loaded.path, inlineTask, false, { force });
    return;
  }

  await repl(loaded.path, logger, unattended);
}

function printSessionHeader(
  config: CompanyConfig,
  factory: ProviderFactory,
  defaultProvider: string,
  configPath: string,
): void {
  const primaryId =
    config.mode === 'single'
      ? config.singleAgent
      : (config.finalAgent ?? config.workflowOrder[0] ?? config.singleAgent);
  const primary = config.roles[primaryId];
  const chain = primary
    ? factory.describeChain([primary.provider, ...primary.fallback])
    : [];
  const providerLine = `${paint(defaultProvider, 'bold')} ${paint('default', 'dim')} ${paint(
    dot(),
    'dim',
  )} ${chain
    .map((provider) =>
      provider.configured
        ? paint(provider.id, 'brightGreen')
        : paint(`${provider.id}*`, 'brightRed'),
    )
    .join(paint(` ${arrow()} `, 'dim'))} ${paint(`${dot()} * = no key`, 'dim')}`;

  const activeIds =
    config.mode === 'single'
      ? [config.singleAgent]
      : [...new Set([...config.workflowOrder, ...(config.finalAgent ? [config.finalAgent] : [])])];
  const routing = activeIds
    .map((roleId) => `${roleBadge(roleId)} ${paint(config.roles[roleId]?.provider ?? '?', 'dim')}`)
    .join('  ');

  const mode =
    config.mode === 'single'
      ? `single ${paint(dot(), 'dim')} ${config.singleAgent}`
      : `multi ${paint(dot(), 'dim')} ${config.workflowOrder.join(' -> ')}${
          config.finalAgent ? ` -> ${config.finalAgent} (final)` : ''
        }`;

  writeOut(
    `${renderHeader({
      workspace: config.runtime.workspaceDir,
      configPath,
      mode,
      provider: providerLine,
      routing,
    })}\n\n`,
  );

  const ready = chain.some((provider) => provider.configured);
  if (!ready) {
    writeOut(
      `${box(
        'NEEDS CREDENTIALS',
        [
          'No provider in the active agent chain is configured.',
          `${paint('tapplack config key gemini', 'bold')}   or   ${paint(
            'tapplack config key openrouter',
            'bold',
          )}`,
          paint('Ollama works without a key when it is running locally.', 'dim'),
        ],
        { tone: 'yellow' },
      )}\n\n`,
    );
  }
}

function printCommandError(command: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  writeOut(
    `${box(`${command} FAILED`, [
      message,
      '',
      `${paint('hint', 'dim')} Run ${command} help for usage, or /help for available commands.`,
    ], { tone: 'red' })}\n\n`,
  );
}

function streamFileChange(event: FileChangeEvent): void {
  writeOut(`\n${renderFileChange(event)}\n`);
}

/**
 * Execute the exact action held by the human-approval gate. This deliberately
 * does not rerun the agent: rerunning could repeat earlier work or generate a
 * different action from the one the operator reviewed.
 */
interface ApplyResult {
  ok: boolean;
  /** Error message when ok is false, so the agent can read it and adapt. */
  error?: string;
}

/** Lets the REPL pause its prompt while a long action runs. */
interface InputControl {
  pause(): void;
  resume(): void;
}

/**
 * Prompt abstraction used by both renderers: the full-screen TUI supplies its
 * own input bar, while non-TTY/piped runs use readline. Keeping the rest of the
 * REPL on this interface means approval and task flows are renderer-agnostic.
 */
interface Prompt extends InputControl {
  read(label: string): Promise<string>;
  close(): void;
}

/**
 * Persist a failed manual apply to a temp file so the resume loop can hand the
 * agent a path to inspect, instead of losing the detail in the UI. Best effort:
 * returns null if the write fails, in which case the inline error still flows.
 */
async function writeApplyErrorLog(
  pending: PendingApproval,
  error: string,
  elapsedMs: number,
): Promise<string | null> {
  try {
    const dir = join(tmpdir(), 'tapplack-apply-errors');
    await mkdir(dir, { recursive: true });
    const safeTool = pending.tool.replace(/[^a-z0-9_-]/gi, '_');
    const filePath = join(dir, `${safeTool}-${randomUUID()}.log`);
    const body = [
      '# Manual apply failure',
      `time: ${new Date().toISOString()}`,
      `agent: ${pending.agentId}`,
      `tool: ${pending.tool}`,
      `elapsed_ms: ${elapsedMs}`,
      `args: ${JSON.stringify(pending.args).slice(0, 2_000)}`,
      '',
      '## error',
      error,
      '',
    ].join('\n');
    await writeFile(filePath, body, 'utf8');
    return filePath;
  } catch {
    return null;
  }
}

async function applyPendingAction(
  pending: PendingApproval,
  config: CompanyConfig,
  tools: ReturnType<typeof createToolRegistry>,
  inputControl?: InputControl,
  writeMutex?: Orchestrator['writeMutex'],
): Promise<ApplyResult> {
  // Stop the interactive prompt from accepting/echoing input while the command
  // runs, so the "you ›" prompt cannot appear or stack mid-execution.
  inputControl?.pause();
  const startedAt = Date.now();
  let heartbeat: NodeJS.Timeout | undefined;
  const tui = activeTui?.enabled ? activeTui : null;
  let tuiEnded = false;
  const endTui = (phase: 'done' | 'failed' | 'timeout'): void => {
    if (!tui || tuiEnded) return;
    tuiEnded = true;
    tui.endExecution(phase);
  };
  try {
    const tool = tools.get(pending.tool as ToolName);
    if (!tool) {
      const message = `The pending tool "${pending.tool}" is not available in the current tool registry.`;
      const logPath = await writeApplyErrorLog(pending, message, Date.now() - startedAt);
      const error = logPath ? `[ERROR LOG SAVED TO: ${logPath}]\n${message}` : message;
      writeOut(
        `${box('APPLY FAILED', [
          message,
          ...(logPath ? [paint(`full error log: ${logPath}`, 'dim')] : []),
          'Check the agent tool configuration.',
        ], { tone: 'red' })}\n`,
      );
      return { ok: false, error };
    }

    const controller = new AbortController();
    if (tui) tui.setAbortHandler(() => controller.abort());
    let diff = '';
    const ctx: ToolContext = {
      workspaceDir: config.runtime.workspaceDir,
      signal: controller.signal,
      log: (line) => {
        if (tui) tui.capture(line, 'info', 'cmd');
      },
      onFileChange: (change) => {
        diff = renderFileChange({ role: pending.agentId, change });
      },
      ...(tui ? { onOutput: streamToolOutput } : {}),
    };

    if (tui) {
      tui.beginExecution(summarizeAction(pending.tool, pending.args), pending.agentId);
    } else {
      writeOut(
        `${box('APPLYING ACTION', [
          `${paint('agent', 'dim')}  ${pending.agentId}`,
          `${paint('action', 'dim')} ${summarizeAction(pending.tool, pending.args)}`,
          '',
          paint('Running now — the input prompt is paused until it finishes.', 'dim'),
        ], { tone: 'cyan' })}\n`,
      );
    }
    const preview = await renderPendingPreview(pending, config.runtime.workspaceDir);
    if (preview) {
      if (tui) tui.capture(preview, 'info', 'preview');
      else writeOut(`${preview}\n`);
    }

    // The TUI updates elapsed time on its own throttled cadence; the plain
    // renderer still needs a periodic line so long commands do not look frozen.
    if (!tui && pending.tool === 'run_command') {
      heartbeat = setInterval(() => {
        const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        writeOut(`${paint(`… still running (${seconds}s)`, 'dim')}\n`);
      }, 5_000);
      heartbeat.unref();
    }

    const result = writeMutex
      ? await writeMutex.run(() => executeTool(tool, 'manual-apply', pending.args, ctx))
      : await executeTool(tool, 'manual-apply', pending.args, ctx);
    const elapsedMs = Date.now() - startedAt;
    const outcome = classifyCommandResult(result);
    const title = result.ok ? 'APPLIED' : outcome === 'timeout' ? 'APPLY TIMEOUT' : 'APPLY FAILED';
    let error = result.content;
    let logPath: string | null = null;
    if (!result.ok) {
      logPath = await writeApplyErrorLog(pending, result.content, elapsedMs);
      if (logPath) error = `[ERROR LOG SAVED TO: ${logPath}]\n${result.content}`;
    }

    if (tui) {
      if (logPath) {
        tui.addErrorLog(logPath, firstLine(result.content), summarizeAction(pending.tool, pending.args));
      }
      tui.capture(
        result.ok ? `APPLIED in ${elapsedMs}ms` : `${title}: ${firstLine(result.content)}`,
        result.ok ? 'success' : outcome === 'timeout' ? 'warn' : 'error',
        'apply',
      );
      endTui(result.ok ? 'done' : outcome === 'timeout' ? 'timeout' : 'failed');
    } else {
      const detail = result.ok
        ? `${paint('OK', 'bold', 'brightGreen')} action completed in ${elapsedMs}ms`
        : outcome === 'timeout'
          ? `${paint('TIMEOUT', 'bold', 'yellow')} command hit its time limit and was stopped after ${elapsedMs}ms\n${result.content}`
          : `${paint('ERR', 'bold', 'brightRed')} ${result.content}`;
      writeOut(
        `${box(title, [
          detail,
          ...(logPath ? [paint(`full error log: ${logPath}`, 'dim')] : []),
          ...(result.ok ? [] : ['The agent will evaluate the error and try an alternative.']),
        ], { tone: result.ok ? 'brightGreen' : outcome === 'timeout' ? 'yellow' : 'red' })}\n`,
      );
    }
    if (diff) {
      if (tui) tui.capture(diff, 'info', 'diff');
      else writeOut(`${diff}\n`);
    }
    return result.ok ? { ok: true } : { ok: false, error };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const elapsedMs = Date.now() - startedAt;
    const logPath = await writeApplyErrorLog(pending, message, elapsedMs);
    const full = logPath ? `[ERROR LOG SAVED TO: ${logPath}]\n${message}` : message;
    if (tui) {
      if (logPath) {
        tui.addErrorLog(logPath, firstLine(message), summarizeAction(pending.tool, pending.args));
      }
      tui.capture(`APPLY FAILED: ${firstLine(message)}`, 'error', 'apply');
      endTui('failed');
    } else {
      writeOut(
        `${box('APPLY FAILED', [
          message,
          ...(logPath ? [paint(`full error log: ${logPath}`, 'dim')] : []),
          'The agent will evaluate and adapt.',
        ], { tone: 'red' })}\n`,
      );
    }
    return { ok: false, error: full };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (tui) tui.setAbortHandler(null);
    endTui('failed');
    inputControl?.resume();
  }
}

async function renderPendingPreview(
  pending: PendingApproval,
  workspaceDir: string,
): Promise<string | null> {
  if (pending.tool !== 'write_file') return null;

  const relPath = typeof pending.args['path'] === 'string' ? pending.args['path'].trim() : '';
  const content = typeof pending.args['content'] === 'string' ? pending.args['content'] : null;
  if (!relPath || content === null) return null;

  let before: string | null = null;
  try {
    before = await readFile(resolveInsideWorkspace(workspaceDir, relPath), 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      const message = error instanceof Error ? error.message : String(error);
      return paint(`preview unavailable (${message}); the action has not been applied yet`, 'yellow');
    }
    // A missing file is a normal create operation, not a preview failure.
    before = null;
  }
  return renderDiff({ path: relPath, before, after: content }, { maxLines: 60 });
}

async function runTask(
  orchestrator: Orchestrator,
  config: CompanyConfig,
  configPath: string,
  task: string,
  interactive: boolean,
  options: {
    force?: boolean;
    priorContext?: string;
    appliedActions?: { tool: string; args: Record<string, unknown> }[];
  } = {},
): Promise<RunReport | null> {
  const controller = new AbortController();
  const onSigint = (): void => {
    writeOut(`\n${paint('WRN', 'bold', 'yellow')} aborting gracefully; partial artifacts will be saved\n`);
    controller.abort();
  };
  process.once('SIGINT', onSigint);
  // Raw mode swallows SIGINT, so the TUI forwards Ctrl+C through this handler.
  if (activeTui?.enabled) activeTui.setAbortHandler(() => controller.abort());

  try {
    const intent = classifyIntent(task);
    const forced = Boolean(options.force);

    if (!forced && intent.kind !== 'task') {
      writeOut(`\n${renderIntentTriage(intent)}\n`);

      if (intent.kind === 'question') {
        try {
          const answer = await quickAnswer(
            config,
            new ProviderFactory(config),
            task,
            controller.signal,
          );
          writeOut(`\n${renderQuickAnswer(answer)}\n`);
        } catch (error) {
          writeOut(`\n${renderQuickAnswerError(intent, error)}\n`);
          if (!interactive) process.exitCode = 1;
        }
      } else {
        writeOut(`\n${renderIntentReply(intent)}\n`);
      }
      return null;
    }

    if (forced) {
      writeOut(`\n${renderTaskReceipt(task, { forced: true })}\n`);
    } else {
      writeOut(`\n${renderIntentTriage(intent)}\n`);
      writeOut(`\n${renderTaskReceipt(task, { forced: false })}\n`);
    }

    const executionLabel = task.replace(/\s+/g, ' ').trim().slice(0, 64) || 'task';
    activeTui?.beginExecution(executionLabel, 'orchestrator');
    let report: RunReport;
    try {
      report = await orchestrator.run(
        task,
        controller.signal,
        options.priorContext,
        options.appliedActions,
      );
    } catch (error) {
      activeTui?.endExecution('failed');
      throw error;
    }
    activeTui?.endExecution(report.incidents.length > 0 ? 'failed' : 'done');
    activeTui?.setProvider({ tokens: report.totals.totalTokens });
    if (report.errorLogPaths && report.errorLogPaths.length > 0) {
      for (const path of report.errorLogPaths) {
        activeTui?.addErrorLog(path, 'orchestrator retry error');
      }
    }
    writeOut(`\n${renderRunSummary(report, config, configPath)}\n`);
    return report;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeOut(
      `\n${box('RUN FAILED', [message, '', `${paint('config', 'dim')} ${configPath}`], {
        tone: 'red',
      })}\n`,
    );
    if (!interactive) process.exitCode = 1;
    return null;
  } finally {
    if (activeTui?.enabled) activeTui.setAbortHandler(null);
    process.off('SIGINT', onSigint);
  }
  return null;
}

async function repl(configPath: string, logger: Logger, unattended = false): Promise<void> {
  let config = loadCompanyConfig();
  let factory = new ProviderFactory(config);

  // Create error logs directory for failed task error logs.
  const errorLogsDir = config.runtime.errorLogsDir
    ? config.runtime.errorLogsDir
    : join(config.runtime.runsDir, 'error-logs');
  await mkdir(errorLogsDir, { recursive: true });

  let askUserImpl: (question: string, options: string[]) => Promise<string> =
    async () => config.features.intervention.defaultAnswer;
  let orchestrator = new Orchestrator({
    config,
    logger,
    onFileChange: streamFileChange,
    onToolOutput: streamToolOutput,
    errorLogsDir,
    askUser: (question, options) => askUserImpl(question, options),
  });

  // Conversation context carried across tasks inside one REPL chat session.
  let sessionContext = '';
  const sessionId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const sessionMemoryDir = join(config.runtime.runsDir, 'sessions');
  const sessionMemoryPath = join(sessionMemoryDir, `${sessionId}.md`);
  let pendingApproval: PendingApproval | null = null;
  let pendingTask = '';
  let pendingPriorContext = '';
  /** Side-effect actions the operator has applied in this REPL session (so later invocations do not repeat them). */
  let appliedActions: { tool: string; args: Record<string, unknown> }[] = [];
  /** Outcomes of every task run in this REPL session, so failures are visible and can be carried into context. */
  interface TaskOutcome {
    task: string;
    status: 'success' | 'failed' | 'pending';
    reason?: string;
    finishedAt: string;
    runId?: string;
  }
  const taskHistory: TaskOutcome[] = [];
  let tools = createToolRegistry(config.runtime.allowNetworkTools);

  // Config edits inside the REPL must take effect without a restart.
  const refresh = (): void => {
    config = loadCompanyConfig();
    factory = new ProviderFactory(config);
    orchestrator = new Orchestrator({
      config,
      logger,
      onFileChange: streamFileChange,
      onToolOutput: streamToolOutput,
      errorLogsDir,
      askUser: (question, options) => askUserImpl(question, options),
    });
    tools = createToolRegistry(config.runtime.allowNetworkTools);
    refreshTuiProvider();
  };

  // Viewport-based TUI. Enabled only on a real TTY; piped/CI runs fall back to
  // plain appended snapshots so logs stay readable and tests stay deterministic.
  const tui = new TuiSession({
    out: (text) => stdout.write(text),
    columns: () => stdout.columns ?? 80,
    rows: () => stdout.rows ?? 24,
  });
  tui.attachLogger(logger);
  activeTui = tui;

  // Keep the compact header/status bar in sync with the effective routing.
  let refreshTuiProvider = (): void => {};
  refreshTuiProvider = (): void => {
    const agentId =
      config.mode === 'single' ? config.singleAgent : (config.workflowOrder[0] ?? config.singleAgent);
    const role = config.roles[agentId];
    const provider = config.providers.find((entry) => entry.id === role?.provider);
    tui.setProvider({
      mode: config.mode,
      agent: agentId,
      provider: provider?.label ?? role?.provider,
      model: role?.model ?? provider?.model ?? provider?.defaultModel,
    });
  };
  refreshTuiProvider();
  tui.start();

  await mkdir(sessionMemoryDir, { recursive: true });
  await writeFile(sessionMemoryPath, `# Tapplack chat session ${sessionId}\n\nStarted: ${new Date().toISOString()}\n`, 'utf8');

  writeOut(`${divider('READY')}\n`);
  writeOut(
    `${paint('Type a task', 'dim')} ${paint(dot(), 'dim')} ${paint('/config', 'bold', 'cyan')} ${paint(
      '/skills',
      'bold',
      'cyan',
    )} ${paint('/status', 'bold', 'cyan')} ${paint('/help', 'bold', 'cyan')} ${paint(
      '/exit',
      'bold',
      'cyan',
    )}\n`,
  );
  writeOut(`${paint('Tab completes slash commands', 'dim')}\n\n`);

  const persistTurn = async (user: string, assistant: string): Promise<void> => {
    const turn = `\n\n## User\n\n${user.trim()}\n\n## Tapplack\n\n${assistant.trim() || '(no final text)' }\n`;
    sessionContext = [sessionContext, `USER: ${user.trim()}\nTAPPLACK: ${assistant.trim()}`]
      .filter(Boolean).join('\n\n---\n\n');
    await writeFile(sessionMemoryPath, turn, { encoding: 'utf8', flag: 'a' });
  };

  const appliedSection = (): string =>
    appliedActions.length > 0
      ? `\n\nACTIONS ALREADY APPLIED (do not repeat):\n${appliedActions
          .map((a) => `- ${a.tool}: ${JSON.stringify(a.args).slice(0, 200)}`)
          .join('\n')}`
      : '';

  /** Recursively sort object keys so equivalent arguments produce identical JSON. */
  const normalizeArgs = (value: unknown): unknown => {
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
  };

  const markApplied = (action: PendingApproval): void => {
    if (
      !appliedActions.some(
        (a) =>
          a.tool === action.tool &&
          JSON.stringify(normalizeArgs(a.args)) === JSON.stringify(normalizeArgs(action.args)),
      )
    ) {
      appliedActions.push(action);
    }
  };

  /** Record the outcome of one task so it can be shown via /history and carried into later agent context. */
  const recordTaskOutcome = (task: string, report: RunReport | null, error?: unknown): void => {
    const now = new Date().toISOString();
    if (error || report === null) {
      taskHistory.push({
        task,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error) || 'Task failed with no report',
        finishedAt: now,
      });
      return;
    }
    if (report?.pendingApproval) {
      taskHistory.push({
        task,
        status: 'pending',
        reason: `Waiting for human approval: ${report.pendingApproval.tool}`,
        finishedAt: now,
        runId: report.runId,
      });
      return;
    }
    const failedStages = report.stages.filter(
      (s) => !s.skipped && (s.record.finishReason === 'error' || s.record.finishReason === 'aborted'),
    );
    const abortedReason = report.stages
      .filter((s) => !s.skipped && s.record.finishReason === 'aborted')
      .map((s) => `${s.role}: aborted`)
      .join('; ');
    if (failedStages.length > 0 || report.incidents.length > 0 || abortedReason) {
      taskHistory.push({
        task,
        status: 'failed',
        reason:
          abortedReason ||
          failedStages
            .map((s) => `${s.role}: ${s.record.finishReason}`)
            .join('; ') ||
          report.incidents.join('; '),
        finishedAt: now,
        runId: report.runId,
      });
      return;
    }
    taskHistory.push({
      task,
      status: 'success',
      finishedAt: now,
      runId: report.runId,
    });
  };

  /** Human-readable summary of task outcomes in this session (used as agent context). */
  const taskHistorySummary = (): string => {
    if (taskHistory.length === 0) return '';
    const lines = taskHistory.map((t, i) => {
      const label = t.status === 'success' ? '✓' : t.status === 'pending' ? '⏳' : '✗';
      const reason = t.reason ? ` — ${t.reason}` : '';
      return `${i + 1}. [${label}] ${t.task}${reason}`;
    });
    return `TASK HISTORY (this session):\n${lines.join('\n')}`;
  };

  const resumeOriginalTask = async (
    carriedAppliedActions: PendingApproval[] = [],
    applyFailure?: { tool: string; args: Record<string, unknown>; error: string },
  ): Promise<RunReport | null> => {
    if (!pendingTask) return null;
    const originalTask = pendingTask;
    const prior = [pendingPriorContext, sessionContext].filter(Boolean).join('\n\n---\n\n');
    for (const action of carriedAppliedActions) markApplied(action);
    pendingTask = '';
    pendingPriorContext = '';

    const failureSection = applyFailure
      ? `\n\nPREVIOUS APPLY FAILED (read this and adapt):\n- Tool: ${applyFailure.tool}\n- Args: ${JSON.stringify(applyFailure.args).slice(0, 300)}\n- Error: ${applyFailure.error}\n\nThis error is NOT a reason to give up. Try at least two different approaches before considering the task blocked — for example use a different command, read related files first, or write a simpler version. Do not repeat the exact same failing action.` : '';

    const buildResumeTask = (extraHint: string): string =>
      `Continue the original task to completion. ${extraHint} Inspect the current workspace state, do not repeat completed actions, identify any remaining required actions, execute them, verify the result, and report only when the task is complete.${appliedSection()}${failureSection}\n\nORIGINAL TASK:\n${originalTask}`;

    let report = await runTask(
      orchestrator, config, configPath,
      buildResumeTask(applyFailure
        ? 'The previous apply failed. See the error above and try a different approach to reach the goal.'
        : 'The previously pending action has now been applied.'),
      true,
      { force: true, priorContext: prior || undefined, appliedActions },
    );

    // Keep invoking the agent until it either:
    //   - completes the task (finishReason !== 'aborted' && !== 'error' && no pending approval)
    //   - explicitly aborts (TASK STATUS: aborted -> finishReason === 'aborted')
    //   - fails (finishReason === 'error')
    //   - requests another human approval (pendingApproval)
    // After an apply failure we give the agent up to 10 rounds to adapt before
    // treating the task as failed and moving on.
    const lastFinishReason = (r: RunReport | null): string | null => {
      if (!r) return null;
      const last = [...r.stages].reverse().find((s) => !s.skipped);
      return last?.record.finishReason ?? null;
    };

    let rounds = 0;
    while (true) {
      rounds += 1;
      const reason = lastFinishReason(report);

      // Agent explicitly aborted: it knows it cannot continue.
      if (reason === 'aborted') {
        pendingApproval = null;
        if (report) await persistTurn(originalTask, report.finalReport);
        recordTaskOutcome(originalTask, report);
        return report;
      }

      // Hard failure: cannot continue.
      if (reason === 'error' && !report?.pendingApproval) {
        pendingApproval = null;
        if (report) await persistTurn(originalTask, report.finalReport);
        recordTaskOutcome(originalTask, report);
        return report;
      }

      // Task completed successfully.
      if (report && !report.pendingApproval && reason !== 'error' && reason !== 'aborted') {
        pendingApproval = null;
        if (report) await persistTurn(originalTask, report.finalReport);
        recordTaskOutcome(originalTask, report);
        return report;
      }

      // Human approval needed.
      if (report?.pendingApproval) {
        const next = report.pendingApproval;
        if (activeTui?.enabled) {
          activeTui.openApproval({
            agentId: next.agentId,
            tool: next.tool,
            summary: summarizeAction(next.tool, next.args),
            reason: next.reason,
          });
        } else {
          writeOut(`\n${box('ACTION NEEDS APPROVAL', [
            `${paint('agent', 'dim')}  ${next.agentId}`,
            `${paint('action', 'dim')} ${summarizeAction(next.tool, next.args)}`,
            '',
            next.reason,
            '',
            `${paint('y', 'bold', 'brightCyan')} apply this exact action`,
            `${paint('n', 'bold', 'brightGreen')} keep pending for /apply`,
          ], { tone: 'brightYellow' })}\n`);
        }
        const preview = await renderPendingPreview(next, config.runtime.workspaceDir);
        if (preview) {
          if (activeTui?.enabled) activeTui.capture(preview, 'info', 'preview');
          else writeOut(`${preview}\n`);
        }
        const answer = (await prompt.read('Apply this exact action? [y/N]: ')).trim().toLowerCase();
        activeTui?.resolveApproval();
        if (!['y', 'yes', 'a', 'auto'].includes(answer)) {
          pendingApproval = next;
          pendingTask = originalTask;
          pendingPriorContext = prior;
          writeOut(`${paint('PENDING', 'bold', 'yellow')} use /apply when ready\n\n`);
          return null;
        }
        const result = await applyPendingAction(next, config, tools, prompt, orchestrator.writeMutex);
        if (!result.ok) {
          // Apply failed: recurse so the agent can adapt with the error in context.
          const nextReport = await resumeOriginalTask(
            [],
            { tool: next.tool, args: next.args, error: result.error ?? 'unknown apply error' },
          );
          recordTaskOutcome(originalTask, nextReport);
          return nextReport;
        }
        markApplied(next);
        report = await runTask(
          orchestrator, config, configPath,
          buildResumeTask('The latest pending action has now been applied.'),
          true,
          { force: true, priorContext: [prior, report.finalReport].filter(Boolean).join('\n\n---\n\n'), appliedActions },
        );
        continue;
      }

      // After an apply failure, give the agent more rounds to adapt. Stop
      // retrying after 10 rounds so we don't loop forever on an impossible task.
      if (applyFailure && rounds < 10) {
        report = await runTask(
          orchestrator, config, configPath,
          buildResumeTask(`Attempt ${rounds}: the previous apply still failed (${applyFailure.error}). Try a completely different approach to reach the goal.`),
          true,
          { force: true, priorContext: [prior, report?.finalReport].filter(Boolean).join('\n\n---\n\n'), appliedActions },
        );
        continue;
      }

      // No more retries: treat as failed and move on.
      pendingApproval = null;
      if (report) await persistTurn(originalTask, report.finalReport);
      recordTaskOutcome(originalTask, report);
      return report;
    }
  };

  // Create the readline prompt interface only for non-TTY/piped runs. When the
  // full-screen TUI owns the terminal it reads raw stdin itself; keeping a
  // readline interface alive on the same stdin would register a second data
  // listener and cause every keystroke to be processed (and echoed) twice.
  let rl: ReturnType<typeof createInterface> | undefined;
  if (!tui.enabled) {
    rl = createInterface({
      input: stdin,
      output: stdout,
      terminal: Boolean(stdout.isTTY),
      completer: (line: string) => completeSlash(line),
    });
  }

  const prompt: Prompt = tui.enabled
    ? {
        read: (label: string) => tui.readLine(label),
        pause: () => tui.pauseInput(),
        resume: () => tui.resumeInput(),
        close: () => undefined,
      }
    : {
        read: (label: string) => rl!.question(label),
        pause: () => {
          try {
            rl!.pause();
          } catch {
            /* interface already closed */
          }
        },
        resume: () => {
          try {
            rl!.resume();
          } catch {
            /* interface already closed */
          }
        },
        close: () => {
          try {
            rl!.close();
          } catch {
            /* interface already closed */
          }
        },
      };

  // v0.2026.2: keep human questions bounded. At most a few options, a fixed
  // deadline, and a safe default on blank/timeout or in unattended runs.
  askUserImpl = async (question, options) => {
    const settings = config.features.intervention;
    if (unattended || !settings.enabled || options.length === 0) {
      return settings.defaultAnswer;
    }
    const listed = options
      .slice(0, settings.maxOptions)
      .map((option, index) => `${index + 1}) ${option}`)
      .join('\n');
    const label = `${paint(`ask › ${question}`, 'bold', 'yellow')}\n${listed}\n${paint(`Enter = ${settings.defaultAnswer}`, 'dim')}\n> `;
    const raw = await withTimeout(prompt.read(label), settings.timeoutMs, '');
    const answer = raw.trim();
    if (!answer) return settings.defaultAnswer;
    const index = Number(answer);
    if (Number.isInteger(index) && index >= 1 && index <= options.length) {
      return options[index - 1] ?? answer;
    }
    return answer;
  };

  try {
    for (;;) {
      let input = (await prompt.read(paint('you › ', 'bold', 'magenta'))).trim();
      if (input.length === 0) continue;

      if (input === '/exit' || input === '/quit') break;

      if (input === '/help') {
        writeOut(
          `${box(
            'COMMANDS',
            [
              `${paint('/status', 'bold', 'cyan')}              provider routing and readiness`,
              `${paint('/config', 'bold', 'cyan')}              interactive agent + skill editor`,
              `${paint('/config show|set|get', 'bold', 'cyan')}  non-interactive config access`,
              `${paint('/skills', 'bold', 'cyan')}              list skills and agent bindings`,
              `${paint('/skills attach <agent> <id>', 'bold', 'cyan')}  pin a skill`,
              `${paint('/skills mode <agent> <mode>', 'bold', 'cyan')}  off | manual | auto`,
              `${paint('/apply', 'bold', 'cyan')}              apply the pending action`,
              `${paint('/apply status', 'bold', 'cyan')}      inspect the pending action`,
              `${paint('/apply cancel', 'bold', 'cyan')}      discard the pending action`,
              `${paint('/learn', 'bold', 'cyan')}              show local learning entries`,
              `${paint('/learn reset', 'bold', 'cyan')}       forget everything learned on this device`,
              `${paint('/history', 'bold', 'cyan')}             show task outcomes (success/failed/pending + reasons)`,
              `${paint('/history clear', 'bold', 'cyan')}       clear the task history`,
              `${paint('/view <name>', 'bold', 'cyan')}         switch page: ${VIEW_ORDER.join(' / ')}`,
              `${paint('/logs [up|down|top]', 'bold', 'cyan')}  scroll the log + temp error inspector`,
              `${paint('/menu', 'bold', 'cyan')}                interactive view/shortcut menu (keys)`,
              `${paint('/next', 'bold', 'cyan')} / ${paint('/prev', 'bold', 'cyan')}           cycle pages`,
              `${paint('/force <task>', 'bold', 'cyan')}        bypass the intent gate`,
              `${paint('/help', 'bold', 'cyan')}                this list`,
              `${paint('/exit', 'bold', 'cyan')}                quit`,
              '',
              paint('Tab completes slash commands and subcommands.', 'dim'),
              paint('Anything else is intent-gated: chat/meta/vague stay local, questions get one call, real tasks run the configured agent(s).', 'dim'),
            ],
            { tone: 'cyan' },
          )}\n\n`,
        );
        continue;
      }

      if (input === '/status') {
        printStatus(config, factory, loadTapplackConfig().config, configPath, false);
        continue;
      }

      if (input === '/skills' || input.startsWith('/skills ')) {
        try {
          const parts = input === '/skills'
            ? []
            : tokenizeCommandLine(input.slice('/skills '.length));
          if (parts[0] === 'help' || parts[0] === '--help' || parts[0] === '-h') {
            writeOut(`${renderSkillsHelp()}\n`);
          } else if (skillsCommand(parts)) {
            refresh();
          }
        } catch (error) {
          printCommandError('/skills', error);
        }
        continue;
      }

      if (input === '/config') {
        try {
          // Open the TUI CONFIG tab when the full-screen TUI is active.
          if (activeTui?.enabled) {
            activeTui.setView('config');
            continue;
          }
          // Non-TTY: fall back to interactive readline config menu.
          await configMenu(rl);
          refresh();
        } catch (error) {
          printCommandError('/config', error);
        }
        continue;
      }
      if (input.startsWith('/config ')) {
        const parts = tokenizeCommandLine(input.slice('/config '.length));
        const sub = (parts[0] ?? '').toLowerCase();

        // These two need the terminal in a state the REPL does not own.
        if (sub === 'key' && parts.length < 3) {
          writeOut(
            `${paint('hint', 'dim')} open ${paint('/config', 'bold')} and choose option 2 for masked key entry\n\n`,
          );
          continue;
        }
        if (sub === 'edit' || sub === 'open') {
          writeOut(
            `${paint('hint', 'dim')} open ${paint('/config', 'bold')} and choose option 6 to launch the editor\n\n`,
          );
          continue;
        }

        try {
          await configCommand(parts, { tuiActive: activeTui?.enabled ?? false });
          refresh();
        } catch (error) {
          printCommandError('/config', error);
        }
        continue;
      }

      if (input === '/apply' || input.startsWith('/apply ')) {
        const subcommand = input.slice('/apply'.length).trim().toLowerCase();

        if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
          writeOut(
            `${box('APPLY', [
              `${paint('/apply', 'bold', 'cyan')}          apply the pending action`,
              `${paint('/apply status', 'bold', 'cyan')}  inspect the pending action`,
              `${paint('/apply cancel', 'bold', 'cyan')}  discard the pending action`,
            ], { tone: 'cyan' })}\n\n`,
          );
          continue;
        }

        if (!pendingApproval) {
          writeOut(
            `${box('PENDING ACTION', [
              'There is no action waiting for approval.',
              '',
              `${paint('hint', 'dim')} Set an agent to manual approval with ${paint('autoApply=false', 'bold')}, then run a task.`,
            ], { tone: 'yellow' })}\n\n`,
          );
          continue;
        }

        if (subcommand === 'status') {
          const pending = pendingApproval;
          writeOut(
            `${box('PENDING ACTION', [
              `${paint('agent', 'dim')}  ${pending.agentId}`,
              `${paint('tool', 'dim')}   ${pending.tool}`,
              `${paint('action', 'dim')} ${summarizeAction(pending.tool, pending.args)}`,
              '',
              pending.reason,
              '',
              paint('This approval is held in memory only; resolve it before exiting the session.', 'dim'),
              '',
              `${paint('next', 'dim')} Run ${paint('/apply', 'bold', 'cyan')} to execute, or ${paint('/apply cancel', 'bold', 'cyan')} to discard.`,
            ], { tone: 'yellow' })}\n`,
          );
          const preview = await renderPendingPreview(pending, config.runtime.workspaceDir);
          if (preview) writeOut(`${preview}\n`);
          writeOut('\n');
          continue;
        }

        if (subcommand === 'cancel') {
          writeOut(
            `${paint('OK', 'bold', 'brightGreen')} discarded pending action: ${summarizeAction(
              pendingApproval.tool,
              pendingApproval.args,
            )}\n\n`,
          );
          pendingApproval = null;
          continue;
        }

        if (subcommand.length > 0) {
          writeOut(`${paint('hint', 'dim')} Usage: /apply [status|cancel]\n\n`);
          continue;
        }

        const pending = pendingApproval;
        const result = await applyPendingAction(pending, config, tools, prompt, orchestrator.writeMutex);
        if (result.ok) {
          markApplied(pending);
          pendingApproval = null;
          await resumeOriginalTask();
        } else {
          // Apply failed: do not keep waiting. Tell the agent what failed and
          // let it evaluate a different approach to reach the goal.
          pendingApproval = null;
          await resumeOriginalTask(
            [],
            { tool: pending.tool, args: pending.args, error: result.error ?? 'unknown apply error' },
          );
        }
        writeOut('\n');
        continue;
      }

      if (input === '/view' || input.startsWith('/view ')) {
        const arg = input.slice('/view'.length).trim().toLowerCase();
        if (arg.length === 0) {
          activeTui?.viewOnce();
          writeOut(
            `${paint('hint', 'dim')} views: ${VIEW_ORDER.join(', ')} ${paint(dot(), 'dim')} use ${paint('/view <name>', 'bold')} or ${paint('/menu', 'bold')}\n${paint(`  ${KEY_HINTS}`, 'dim')}\n\n`,
          );
          continue;
        }
        const view = (VIEW_ORDER as readonly string[]).includes(arg) ? (arg as ViewId) : undefined;
        if (!view) {
          writeOut(`${paint('hint', 'dim')} unknown view "${arg}". Choose: ${VIEW_ORDER.join(', ')}\n\n`);
          continue;
        }
        activeTui?.setView(view);
        continue;
      }

      if (input === '/logs' || input.startsWith('/logs ')) {
        const arg = input.slice('/logs'.length).trim().toLowerCase();
        if (activeTui) {
          const store = activeTui.store;
          store.setView('logs');
          if (arg === 'top' || arg === 'oldest') store.scrollLogs(1_000_000);
          else if (arg === 'bottom' || arg === 'latest') store.scrollLogs(-1_000_000);
          else if (arg === 'up' || arg === 'older') store.scrollLogs(10);
          else if (arg === 'down' || arg === 'newer') store.scrollLogs(-10);
          else if (/^\d+$/u.test(arg)) store.scrollLogs(Number(arg));
          activeTui.viewOnce();
        }
        continue;
      }

      if (input === '/menu' || input === '/views') {
        if (activeTui) {
          if (activeTui.enabled) await activeTui.menu();
          else activeTui.setView('menu');
        }
        continue;
      }

      if (input === '/next' || input === '/prev') {
        activeTui?.cycleView(input === '/next' ? 1 : -1);
        continue;
      }

      if (input === '/learn' || input.startsWith('/learn ')) {
        const sub = input.slice('/learn'.length).trim().toLowerCase();
        const store = new LearningStore(config.features.learning);
        store.load();
        if (sub === 'reset' || sub === '--reset') {
          store.reset();
          writeOut(`${paint('OK', 'bold', 'brightGreen')} local learning reset\n\n`);
        } else {
          writeOut(
            `${box(
              'LOCAL LEARNING',
              [
                `Enabled: ${config.features.learning.enabled ? 'yes' : 'no'}`,
                `Entries: ${store.size}`,
                '',
                store.context(1200) || 'No learned entries yet.',
              ],
              { tone: 'cyan' },
            )}\n\n`,
          );
        }
        continue;
      }

      if (input === '/history' || input.startsWith('/history ')) {
        const sub = input.slice('/history'.length).trim().toLowerCase();
        if (sub === 'clear' || sub === '--clear' || sub === '-c') {
          taskHistory.length = 0;
          writeOut(
            `${paint('OK', 'bold', 'brightGreen')} task history cleared\n\n`,
          );
          continue;
        }
        writeOut(
          `${box(
            'TASK HISTORY',
            taskHistory.length === 0
              ? ['No tasks have been run in this session.']
              : taskHistory.map((t, i) => {
                  const label =
                    t.status === 'success'
                      ? paint('✓', 'bold', 'brightGreen')
                      : t.status === 'pending'
                        ? paint('⏳', 'bold', 'yellow')
                        : paint('✗', 'bold', 'brightRed');
                  const reason = t.reason ? `  ${paint('reason:', 'dim')} ${t.reason}` : '';
                  const runId = t.runId ? `  ${paint('run:', 'dim')} ${t.runId}` : '';
                  return [
                    `${i + 1}. [${label}] ${paint(t.task, 'bold')}${runId}`,
                    reason,
                  ].filter(Boolean).join('\n');
                }),
          )}\n\n`,
        );
        writeOut(
          `${paint('hint', 'dim')} Use ${paint('/history clear', 'dim')} to reset the history.\n\n`,
        );
        continue;
      }

      // `/force` is handled before the unknown-command guard.
      let force = false;
      if (input === '/force') {
        writeOut(
          `${paint('usage:', 'dim')} /force <task>  ${paint('runs the configured workflow without the intent gate', 'dim')}\n\n`,
        );
        continue;
      }
      if (input.startsWith('/force ')) {
        force = true;
        input = input.slice('/force '.length).trim();
        if (input.length === 0) continue;
      }

      if (input.startsWith('/')) {
        const suggestion = nearestSlashCommand(input);
        const root = input.split(/\s+/)[0] ?? input;
        writeOut(
          `${paint('WRN', 'bold', 'yellow')} unknown command "${root}"${
            suggestion
              ? ` ${paint('— did you mean', 'dim')} ${paint(suggestion, 'dim')}?`
              : ''
          }\n${paint('     run /help for the command list', 'dim')}\n\n`,
        );
        continue;
      }

      if (pendingApproval) {
        writeOut(
          `${box('ACTION STILL PENDING', [
            `An action is waiting: ${summarizeAction(pendingApproval.tool, pendingApproval.args)}`,
            '',
            `Run ${paint('/apply', 'bold', 'cyan')} to execute it, ${paint('/apply status', 'bold', 'cyan')} to review it, or ${paint('/apply cancel', 'bold', 'cyan')} to discard it.`,
            'Start another task after resolving this action so it is not lost.',
          ], { tone: 'yellow' })}\n\n`,
        );
        continue;
      }

      const combinedPrior = [sessionContext, taskHistorySummary()].filter(Boolean).join('\n\n---\n\n');
      // Pause the prompt for the whole agent run so input is not echoed or
      // queued while commands are executing.
      prompt.pause();
      let report: RunReport | null;
      try {
        report = await runTask(orchestrator, config, configPath, input, true, {
          force,
          priorContext: combinedPrior || undefined,
        });
      } finally {
        prompt.resume();
      }

      // Record the outcome so the user can review it via /history and later
      // agents can see which earlier tasks failed and why.
      recordTaskOutcome(input, report);

      // Show error log paths so the user can inspect them if needed.
      if (report?.errorLogPaths && report.errorLogPaths.length > 0) {
        writeOut(
          `\n${paint('ERROR LOGS', 'bold', 'brightRed')} ${paint('(saved to temp files)', 'dim')}\n${report.errorLogPaths.map((p) => `  ${p}`).join('\n')}\n`,
        );
      }

      if (report?.pendingApproval) {
        const pending = report.pendingApproval;
        pendingTask = input;
        pendingPriorContext = [sessionContext, report.finalReport].filter(Boolean).join('\n\n---\n\n');
        if (activeTui?.enabled) {
          activeTui.openApproval({
            agentId: pending.agentId,
            tool: pending.tool,
            summary: summarizeAction(pending.tool, pending.args),
            reason: pending.reason,
          });
        } else {
          writeOut(
            `\n${box(
              'ACTION NEEDS APPROVAL',
              [
                `${paint('agent', 'dim')}  ${pending.agentId}`,
                `${paint('action', 'dim')} ${summarizeAction(pending.tool, pending.args)}`,
                '',
                pending.reason,
                '',
                paint('This approval stays in memory only until this REPL session ends.', 'dim'),
                '',
                `${paint('y', 'bold', 'brightCyan')} apply this exact action now`,
                `${paint('n', 'bold', 'brightGreen')} keep it pending for /apply`,
              ],
              { tone: 'brightYellow' },
            )}\n`,
          );
        }

        const preview = await renderPendingPreview(pending, config.runtime.workspaceDir);
        if (preview) {
          if (activeTui?.enabled) activeTui.capture(preview, 'info', 'preview');
          else writeOut(`${preview}\n`);
        }

        const answer = (await prompt.read(
          `Apply this exact action now? [y]es / [n]o (default: no): `,
        )).trim().toLowerCase();
        activeTui?.resolveApproval();

        if (answer === 'y' || answer === 'yes' || answer === 'a' || answer === 'auto') {
          const result = await applyPendingAction(pending, config, tools, prompt, orchestrator.writeMutex);
          if (result.ok) {
            markApplied(pending);
            pendingApproval = null;
            await resumeOriginalTask();
          } else {
            // Apply failed: do not keep waiting. Tell the agent what failed and
            // let it evaluate a different approach to reach the goal.
            pendingApproval = null;
            await resumeOriginalTask(
              [],
              { tool: pending.tool, args: pending.args, error: result.error ?? 'unknown apply error' },
            );
          }
        } else {
          // Enter and every non-affirmative answer keep the action pending.
          pendingApproval = pending;
          writeOut(
            `\n${paint('PENDING', 'bold', 'yellow')} action kept for later ${paint(
              dot(),
              'dim',
            )} run ${paint('/apply', 'bold', 'cyan')} when ready, or ${paint('/apply cancel', 'bold', 'cyan')} to discard\n`,
          );
        }

        writeOut('\n');
        continue;
      }

      if (report && !report.pendingApproval) await persistTurn(input, report.finalReport);

      writeOut('\n');
    }
  } finally {
    activeTui = null;
    tui.dispose();
    prompt.close();
  }

  // Ensure the process exits cleanly after the TUI gives up the terminal.
  // On Windows TTY, paused stdin and removed listeners may not be enough for
  // Node.js to terminate on its own.
  process.exit(0);
}

async function statusCommand(doctor: boolean): Promise<void> {
  const loaded = loadTapplackConfig();
  const config = loadCompanyConfig();
  const factory = new ProviderFactory(config);
  printStatus(config, factory, loaded.config, loaded.path, doctor);
}

function printStatus(
  config: CompanyConfig,
  factory: ProviderFactory,
  globalConfig: ReturnType<typeof loadTapplackConfig>['config'],
  configPath: string,
  doctor: boolean,
): void {
  const routing = renderProviderStatus(config, factory, globalConfig, configPath);
  const blocks = [banner(), '', routing];

  if (doctor) {
    blocks.push('', renderDoctor(config, globalConfig, configPath));
  } else {
    blocks.push(
      '',
      paint(
        `Run \`tapplack doctor\` for runtime diagnostics ${dot()} \`tapplack config\` for credentials and routing.`,
        'dim',
      ),
    );
  }

  writeOut(`${blocks.join('\n')}\n`);
}

function printHelp(): void {
  const width = contentWidth(96);
  writeOut(
    `${banner()}\n\n${box(
      'COMMAND CENTER',
      [
        `${paint('tapplack', 'bold', 'cyan')}                      interactive session`,
        `${paint('tapplack start [task...]', 'bold', 'cyan')}      run a task, or open the REPL`,
        `${paint('tapplack start --force "task"', 'bold', 'cyan')} bypass the intent gate`,
        `${paint('tapplack start --status', 'bold', 'cyan')}       provider readiness`,
        `${paint('tapplack config', 'bold', 'cyan')}               global JSON config`,
        `${paint('tapplack config key gemini', 'bold', 'cyan')}    set an API key safely`,
        `${paint('tapplack config edit', 'bold', 'cyan')}          open the JSON in $EDITOR / notepad`,
        `${paint('tapplack skills', 'bold', 'cyan')}               list third-party skills`,
        `${paint('tapplack skills attach assistant pdf', 'bold', 'cyan')}  pin a skill to an agent`,
        `${paint('tapplack status', 'bold', 'cyan')}               routing and readiness`,
        `${paint('tapplack doctor', 'bold', 'cyan')}               runtime diagnostics`,
        `${paint('tapplack help', 'bold', 'cyan')}                 this help`,
        '',
        ...keyValueLines('intent gate', 'chat/meta/vague stay local; questions get one call', width, 11),
        ...keyValueLines('mode', 'single agent by default; set mode="multi" in the JSON to opt in', width, 11),
        ...keyValueLines('agents', 'define mode, singleAgent, finalAgent, workflowOrder, agents.*', width, 11),
        ...keyValueLines('skills', 'SKILL.md packs; manual pins instructions, auto uses a use_skill tool', width, 11),
        ...keyValueLines('config', getTapplackConfigPath(), width, 11),
        ...keyValueLines('notes', 'explicit env vars override the JSON file', width, 11),
      ],
      { tone: 'brightMagenta', width },
    )}\n`,
  );
}

function printStartHelp(): void {
  const width = contentWidth(96);
  writeOut(
    `${box(
      'TAPPLACK START',
      [
        `${paint('tapplack start', 'bold', 'cyan')}                  interactive session`,
        `${paint('tapplack start <task...>', 'bold', 'cyan')}        one-shot task`,
        `${paint('tapplack start --force <task...>', 'bold', 'cyan')}  bypass the intent gate`,
        `${paint('tapplack start --unattended <task...>', 'bold', 'cyan')}  never wait for human input`,
        `${paint('tapplack start --status', 'bold', 'cyan')}         print provider routing`,
        '',
        ...keyValueLines('workspace', loadCompanyConfig().runtime.workspaceDir, width, 9),
        ...keyValueLines('mode', 'single agent by default; opt into multi in the JSON config', width, 9),
        ...keyValueLines('skills', 'type /skills in the REPL; Tab completes slash commands', width, 9),
        ...keyValueLines('config', getTapplackConfigPath(), width, 9),
        '',
        paint('Greetings, meta questions, and vague prompts are answered locally.', 'dim'),
        paint('Ctrl+C aborts the active run and still writes partial artifacts.', 'dim'),
      ],
      { tone: 'cyan', width },
    )}\n`,
  );
}

function normalizeArgs(argv: string[]): string[] {
  const withoutSeparator = argv.filter((arg, index) => !(index === 0 && arg === '--'));
  return withoutSeparator.map((arg) => arg.trim()).filter((arg) => arg.length > 0);
}

export function printFatal(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const width = contentWidth(96);
  writeOut(
    `\n${box(
      'TAPPLACK ERROR',
      [
        message,
        '',
        `${paint('config', 'dim')} ${getTapplackConfigPath()}`,
        `${paint('hint', 'dim')}   tapplack config edit  ${dot()}  tapplack config init --force`,
      ],
      { width, tone: 'red' },
    )}\n`,
  );
}

export function renderCostLine(inputTokens: number, outputTokens: number, latencyMs: number): string {
  return `${formatTokens(inputTokens + outputTokens)} tokens ${paint(
    dot(),
    'dim',
  )} ${formatDuration(latencyMs)}`;
}
