/**
 * Atma Agent command entrypoint.
 *
 *   atma                      interactive session
 *   atma start [task...]      one-shot task or interactive when no task
 *   atma config               global JSON configuration
 *   atma status               provider readiness
 *   atma doctor               runtime diagnostics
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { loadCompanyConfig } from '../config/company.config.js';
import { getAtmaConfigPath, loadAtmaConfig } from '../config/atma.config.js';
import { Orchestrator } from '../core/orchestrator.js';
import { classifyIntent } from '../core/intent.js';
import { quickAnswer } from '../core/quick-answer.js';
import { ProviderFactory } from '../providers/provider.factory.js';
import { Logger } from '../utils/logger.js';
import { createToolRegistry, executeTool } from '../tools/index.js';
import { resolveInsideWorkspace } from '../tools/safety.js';
import { configCommand, configMenu } from './config.command.js';
import { renderSkillsHelp, skillsCommand } from './skills.command.js';
import { completeSlash, nearestSlashCommand } from './slash.js';
import { renderDiff, renderFileChange, summarizeAction } from './code.js';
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
import type { CompanyConfig, FileChangeEvent, PendingApproval, RoleConfig, ToolContext, ToolName } from '../types.js';
import type { RunReport } from '../core/orchestrator.js';

const ATMA_VERSION = '1.0.0';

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
      stdout.write(`atma ${ATMA_VERSION}\n`);
      return;

    case '--force':
      // `atma --force "task"` bypasses the intent gate.
      await startCommand(args);
      return;

    default:
      if (command.startsWith('-')) {
        throw new Error(`Unknown option "${command}". Run \`atma help\`.`);
      }
      // `atma "do the thing"` is treated as a one-shot task.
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
  const taskArgs = args.filter((arg) => !['--status', '--doctor', '--force'].includes(arg));
  const inlineTask = taskArgs.join(' ').trim();

  const loaded = loadAtmaConfig();
  const config = loadCompanyConfig();
  const logger = new Logger('atma', config.runtime.logLevel);
  const factory = new ProviderFactory(config);

  if (statusOnly || doctor) {
    printStatus(config, factory, loaded.config, loaded.path, doctor);
    return;
  }

  if (loaded.created) {
    stdout.write(
      `${box(
        'WELCOME TO ATMA AGENT',
        [
          `Created a global config at ${paint(loaded.path, 'bold')}`,
          '',
          `${paint('1', 'bold', 'cyan')} add a provider key   ${paint('atma config key gemini', 'bold')}`,
          `${paint('2', 'bold', 'cyan')} inspect config       ${paint('atma config show', 'bold')}`,
          `${paint('3', 'bold', 'cyan')} start working        ${paint('atma start "your task"', 'bold')}`,
        ],
        { tone: 'green' },
      )}\n\n`,
    );
  }

  printSessionHeader(config, factory, loaded.config.defaultProvider, loaded.path);

  await mkdir(config.runtime.workspaceDir, { recursive: true });
  await mkdir(config.runtime.runsDir, { recursive: true });

  const orchestrator = new Orchestrator({
    config,
    logger,
    onFileChange: streamFileChange,
  });

  if (inlineTask.length > 0) {
    await runTask(orchestrator, config, loaded.path, inlineTask, false, { force });
    return;
  }

  await repl(loaded.path, logger);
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

  stdout.write(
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
    stdout.write(
      `${box(
        'NEEDS CREDENTIALS',
        [
          'No provider in the active agent chain is configured.',
          `${paint('atma config key gemini', 'bold')}   or   ${paint(
            'atma config key openrouter',
            'bold',
          )}`,
          paint('Ollama works without a key when it is running locally.', 'dim'),
        ],
        { tone: 'yellow' },
      )}\n\n`,
    );
  }
}

function streamFileChange(event: FileChangeEvent): void {
  stdout.write(`\n${renderFileChange(event)}\n`);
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
  } catch {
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
  options: { force?: boolean; priorContext?: string } = {},
): Promise<RunReport | null> {
  const controller = new AbortController();
  const onSigint = (): void => {
    process.stderr.write(`\n${paint('WRN', 'bold', 'yellow')} aborting gracefully; partial artifacts will be saved\n`);
    controller.abort();
  };
  process.once('SIGINT', onSigint);

  try {
    const intent = classifyIntent(task);
    const forced = Boolean(options.force);

    if (!forced && intent.kind !== 'task') {
      stdout.write(`\n${renderIntentTriage(intent)}\n`);

      if (intent.kind === 'question') {
        try {
          const answer = await quickAnswer(
            config,
            new ProviderFactory(config),
            task,
            controller.signal,
          );
          stdout.write(`\n${renderQuickAnswer(answer)}\n`);
        } catch (error) {
          stdout.write(`\n${renderQuickAnswerError(intent, error)}\n`);
          if (!interactive) process.exitCode = 1;
        }
      } else {
        stdout.write(`\n${renderIntentReply(intent)}\n`);
      }
      return null;
    }

    if (forced) {
      stdout.write(`\n${renderTaskReceipt(task, { forced: true })}\n`);
    } else {
      stdout.write(`\n${renderIntentTriage(intent)}\n`);
      stdout.write(`\n${renderTaskReceipt(task, { forced: false })}\n`);
    }

    const report = await orchestrator.run(task, controller.signal, options.priorContext);
    stdout.write(`\n${renderRunSummary(report, config, configPath)}\n`);
    return report;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stdout.write(
      `\n${box('RUN FAILED', [message, '', `${paint('config', 'dim')} ${configPath}`], {
        tone: 'red',
      })}\n`,
    );
    if (!interactive) process.exitCode = 1;
    return null;
  } finally {
    process.off('SIGINT', onSigint);
  }
  return null;
}

async function repl(configPath: string, logger: Logger): Promise<void> {
  let config = loadCompanyConfig();
  let factory = new ProviderFactory(config);
  let orchestrator = new Orchestrator({ config, logger, onFileChange: streamFileChange });

  // Conversation context carried across tasks inside one REPL chat session.
  let sessionContext = '';
  let pendingApproval: PendingApproval | null = null;
  const tools = createToolRegistry(config.runtime.allowNetworkTools);

  // Config edits inside the REPL must take effect without a restart.
  const refresh = (): void => {
    config = loadCompanyConfig();
    factory = new ProviderFactory(config);
    orchestrator = new Orchestrator({ config, logger, onFileChange: streamFileChange });
  };

  const rl = createInterface({
    input: stdin,
    output: stdout,
    terminal: Boolean(stdout.isTTY),
    completer: (line: string) => completeSlash(line),
  });

  stdout.write(`${divider('READY')}\n`);
  stdout.write(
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
  stdout.write(`${paint('Tab completes slash commands', 'dim')}\n\n`);

  try {
    for (;;) {
      let input = (await rl.question(paint('you › ', 'bold', 'magenta'))).trim();
      if (input.length === 0) continue;

      if (input === '/exit' || input === '/quit') break;

      if (input === '/help') {
        stdout.write(
          `${box(
            'COMMANDS',
            [
              `${paint('/status', 'bold', 'cyan')}              provider routing and readiness`,
              `${paint('/config', 'bold', 'cyan')}              interactive agent + skill editor`,
              `${paint('/config show|set|get', 'bold', 'cyan')}  non-interactive config access`,
              `${paint('/skills', 'bold', 'cyan')}              list skills and agent bindings`,
              `${paint('/skills attach <agent> <id>', 'bold', 'cyan')}  pin a skill`,
              `${paint('/skills mode <agent> <mode>', 'bold', 'cyan')}  off | manual | auto`,
              `${paint('/apply', 'bold', 'cyan')}              apply the pending action manually`,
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
        printStatus(config, factory, loadAtmaConfig().config, configPath, false);
        continue;
      }

      if (input === '/skills') {
        skillsCommand([]);
        continue;
      }
      if (input.startsWith('/skills ')) {
        const parts = input.slice('/skills '.length).trim().split(/\s+/).filter(Boolean);
        if (parts[0] === 'help' || parts[0] === '--help' || parts[0] === '-h') {
          stdout.write(`${renderSkillsHelp()}\n`);
        } else if (skillsCommand(parts)) {
          refresh();
        }
        continue;
      }

      if (input === '/config') {
        await configMenu(rl);
        refresh();
        continue;
      }
      if (input.startsWith('/config ')) {
        const parts = input.slice('/config '.length).trim().split(/\s+/).filter(Boolean);
        const sub = (parts[0] ?? '').toLowerCase();

        // These two need the terminal in a state the REPL does not own.
        if (sub === 'key' && parts.length < 3) {
          stdout.write(
            `${paint('hint', 'dim')} open ${paint('/config', 'bold')} and choose option 2 for masked key entry\n\n`,
          );
          continue;
        }
        if (sub === 'edit' || sub === 'open') {
          stdout.write(
            `${paint('hint', 'dim')} open ${paint('/config', 'bold')} and choose option 6 to launch the editor\n\n`,
          );
          continue;
        }

        await configCommand(parts);
        refresh();
        continue;
      }

      if (input === '/apply' || input.startsWith('/apply ')) {
        if (!pendingApproval) {
          stdout.write(
            `\n${box(
              'MANUAL APPLY',
              [
                'No pending action to apply.',
                '',
                `${paint('run a task that triggers one first', 'dim')} ${paint(dot(), 'dim')} ${paint(
                  'or set agents.<id>.autoApply=false',
                  'dim',
                )}`,
              ],
              { tone: 'brightYellow' },
            )}\n`,
          );
          continue;
        }
        const pending = pendingApproval;
        const tool = tools.get(pending.tool as ToolName);
        if (!tool) {
          stdout.write(`\n${paint('WRN', 'bold', 'yellow')} unknown tool "${pending.tool}" for manual apply\n`);
          pendingApproval = null;
          continue;
        }

        const controller = new AbortController();
        let diff = '';
        const ctx: ToolContext = {
          workspaceDir: config.runtime.workspaceDir,
          signal: controller.signal,
          log: () => {},
          onFileChange: (change) => {
            diff = renderFileChange({ role: pending.agentId, change });
          },
        };
        const result = await executeTool(tool, 'manual-apply', pending.args, ctx);
        stdout.write(
          `\n${box(
            'MANUAL APPLY',
            [
              `${paint('agent', 'dim')}  ${pending.agentId}`,
              `${paint('action', 'dim')} ${summarizeAction(pending.tool, pending.args)}`,
              '',
              result.ok
                ? `${paint('OK', 'bold', 'brightGreen')} applied by human`
                : `${paint('ERR', 'bold', 'brightRed')} ${result.content}`,
            ],
            { tone: result.ok ? 'brightGreen' : 'brightRed' },
          )}\n`,
        );
        if (diff.length > 0) stdout.write(`${diff}\n`);

        // Keep a failed action pending so the operator can fix the workspace
        // and retry; a successful apply clears it.
        if (result.ok) pendingApproval = null;
        continue;
      }

      // `/force` is handled before the unknown-command guard.
      let force = false;
      if (input === '/force') {
        stdout.write(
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
        stdout.write(
          `${paint('WRN', 'bold', 'yellow')} unknown command "${root}"${
            suggestion
              ? ` ${paint('— did you mean', 'dim')} ${paint(suggestion, 'dim')}?`
              : ''
          }\n${paint('     run /help for the command list', 'dim')}\n\n`,
        );
        continue;
      }

      const report = await runTask(orchestrator, config, configPath, input, true, {
        force,
        priorContext: sessionContext || undefined,
      });

      if (report?.pendingApproval) {
        const pending = report.pendingApproval;
        stdout.write(
          `\n${box(
            'AWAITING HUMAN APPLYMENT',
            [
              `${paint('agent', 'dim')}  ${pending.agentId}`,
              `${paint('action', 'dim')} ${summarizeAction(pending.tool, pending.args)}`,
              '',
              pending.reason,
              '',
              `${paint('a', 'bold', 'brightCyan')} auto-apply this action now`,
              `${paint('m', 'bold', 'brightGreen')} manual apply (keeps it pending for /apply)`,
            ],
            { tone: 'brightYellow' },
          )}\n`,
        );

        const preview = await renderPendingPreview(pending, config.runtime.workspaceDir);
        if (preview) stdout.write(`${preview}\n`);

        const answer = (await rl.question(
          `Auto-apply \`${pending.tool}\`? [a]uto / [m]anual: `,
        )).trim().toLowerCase();

        if (answer === 'a' || answer === 'yes') {
          const pendingRole = config.roles[pending.agentId];
          const approvalConfig: CompanyConfig = {
            ...config,
            roles: {
              ...config.roles,
              [pending.agentId]: { ...(pendingRole ?? ({} as RoleConfig)), autoApply: true },
            },
          };
          const approvalOrchestrator = new Orchestrator({
            config: approvalConfig,
            logger,
            onFileChange: streamFileChange,
          });
          const rerun = await runTask(approvalOrchestrator, approvalConfig, configPath, input, true, {
            force: true,
          });
          pendingApproval = rerun?.pendingApproval ?? null;
          if (rerun) {
            sessionContext = sessionContext
              ? `${sessionContext}\n\n---\n\n${rerun.finalReport}`
              : rerun.finalReport;
            await writeFile(
              join(config.runtime.runsDir, 'session-context.md'),
              sessionContext,
              'utf8',
            );
          }
        } else {
          // Keep the action in memory: `/apply` is the manual application path.
          pendingApproval = pending;
          stdout.write(
            `\n${paint('PENDING', 'bold', 'yellow')} action kept for manual application ${paint(
              dot(),
              'dim',
            )} run ${paint('/apply', 'bold', 'cyan')} to execute it\n`,
          );
        }

        stdout.write('\n');
        continue;
      }

      if (report) {
        sessionContext = sessionContext
          ? `${sessionContext}\n\n---\n\n${report.finalReport}`
          : report.finalReport;
        await writeFile(join(config.runtime.runsDir, 'session-context.md'), sessionContext, 'utf8');

        if (pendingApproval) {
          stdout.write(
            `${paint('note', 'dim')} pending action: ${summarizeAction(
              pendingApproval.tool,
              pendingApproval.args,
            )} ${paint(dot(), 'dim')} run ${paint('/apply', 'bold', 'cyan')} to apply\n`,
          );
        }
      }

      stdout.write('\n');
    }
  } finally {
    rl.close();
  }
}

async function statusCommand(doctor: boolean): Promise<void> {
  const loaded = loadAtmaConfig();
  const config = loadCompanyConfig();
  const factory = new ProviderFactory(config);
  printStatus(config, factory, loaded.config, loaded.path, doctor);
}

function printStatus(
  config: CompanyConfig,
  factory: ProviderFactory,
  globalConfig: ReturnType<typeof loadAtmaConfig>['config'],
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
        `Run \`atma doctor\` for runtime diagnostics ${dot()} \`atma config\` for credentials and routing.`,
        'dim',
      ),
    );
  }

  stdout.write(`${blocks.join('\n')}\n`);
}

function printHelp(): void {
  const width = contentWidth(96);
  stdout.write(
    `${banner()}\n\n${box(
      'COMMAND CENTER',
      [
        `${paint('atma', 'bold', 'cyan')}                      interactive session`,
        `${paint('atma start [task...]', 'bold', 'cyan')}      run a task, or open the REPL`,
        `${paint('atma start --force "task"', 'bold', 'cyan')} bypass the intent gate`,
        `${paint('atma start --status', 'bold', 'cyan')}       provider readiness`,
        `${paint('atma config', 'bold', 'cyan')}               global JSON config`,
        `${paint('atma config key gemini', 'bold', 'cyan')}    set an API key safely`,
        `${paint('atma config edit', 'bold', 'cyan')}          open the JSON in $EDITOR / notepad`,
        `${paint('atma skills', 'bold', 'cyan')}               list third-party skills`,
        `${paint('atma skills attach assistant pdf', 'bold', 'cyan')}  pin a skill to an agent`,
        `${paint('atma status', 'bold', 'cyan')}               routing and readiness`,
        `${paint('atma doctor', 'bold', 'cyan')}               runtime diagnostics`,
        `${paint('atma help', 'bold', 'cyan')}                 this help`,
        '',
        ...keyValueLines('intent gate', 'chat/meta/vague stay local; questions get one call', width, 11),
        ...keyValueLines('mode', 'single agent by default; set mode="multi" in the JSON to opt in', width, 11),
        ...keyValueLines('agents', 'define mode, singleAgent, finalAgent, workflowOrder, agents.*', width, 11),
        ...keyValueLines('skills', 'SKILL.md packs; manual pins instructions, auto uses a use_skill tool', width, 11),
        ...keyValueLines('config', getAtmaConfigPath(), width, 11),
        ...keyValueLines('notes', 'explicit env vars override the JSON file', width, 11),
      ],
      { tone: 'brightMagenta', width },
    )}\n`,
  );
}

function printStartHelp(): void {
  const width = contentWidth(96);
  stdout.write(
    `${box(
      'ATMA START',
      [
        `${paint('atma start', 'bold', 'cyan')}                  interactive session`,
        `${paint('atma start <task...>', 'bold', 'cyan')}        one-shot task`,
        `${paint('atma start --force <task...>', 'bold', 'cyan')}  bypass the intent gate`,
        `${paint('atma start --status', 'bold', 'cyan')}         print provider routing`,
        '',
        ...keyValueLines('workspace', loadCompanyConfig().runtime.workspaceDir, width, 9),
        ...keyValueLines('mode', 'single agent by default; opt into multi in the JSON config', width, 9),
        ...keyValueLines('skills', 'type /skills in the REPL; Tab completes slash commands', width, 9),
        ...keyValueLines('config', getAtmaConfigPath(), width, 9),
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
  stdout.write(
    `\n${box(
      'ATMA ERROR',
      [
        message,
        '',
        `${paint('config', 'dim')} ${getAtmaConfigPath()}`,
        `${paint('hint', 'dim')}   atma config edit  ${dot()}  atma config init --force`,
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
