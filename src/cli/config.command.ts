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
 * `tapplack config` — manage the global JSON configuration.
 *
 * Secrets are masked on every read path. Values can be set directly with
 * dotted keys, through short aliases, or from the interactive menu.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import {
  ConfigError,
  PROVIDER_IDS,
  TOOL_NAMES,
  getTapplackConfigPath,
  getConfigAtPath,
  isAgentId,
  isAgentMode,
  isLogLevel,
  isProviderId,
  isSecretPath,
  isSkillId,
  isSkillMode,
  isToolName,
  loadTapplackConfig,
  maskConfigSecrets,
  maskSecret,
  resetTapplackConfig,
  saveTapplackConfig,
  setConfigAtPath,
} from '../config/tapplack.config.js';
import type { TapplackGlobalConfig, TapplackProviderSettings } from '../config/tapplack.config.js';
import type { ProviderId, SkillMode, ToolName } from '../types.js';
import {
  SKILL_MODES,
  addInlineSkill,
  addSkillFromPath,
  bindSkill,
  removeSkill,
  renderSkills,
  setAgentSkillMode,
  skillsCommand,
} from './skills.command.js';
import { loadCompanyConfig } from '../config/company.config.js';
import {
  arrow,
  box,
  contentWidth,
  dot,
  keyValueLines,
  paint,
  padVisible,
  roleBadge,
  statusBadge,
  truncateVisible,
  unicodeEnabled,
} from '../ui/theme.js';

const NUMERIC_RUNTIME_KEYS = new Set([
  'requestTimeoutMs',
  'retryAttempts',
  'retryBaseDelayMs',
  'retryMaxDelayMs',
  'maxToolRounds',
  'maxAgentCallsPerRun',
]);

const AGENT_FIELDS = new Set([
  'title',
  'division',
  'provider',
  'model',
  'fallback',
  'temperature',
  'maxTokens',
  'tools',
  'reportsTo',
  'prompt',
  'rules',
  'outputContract',
  'enabled',
  'contextBudget',
  'tokenBudget',
  'skills',
  'skillMode',
  'skillBudget',
  'autoApply',
]);

export async function configCommand(args: string[], { tuiActive = false }: { tuiActive?: boolean } = {}): Promise<void> {
  const command = args[0];

  if (command === 'help' || command === '--help' || command === '-h') {
    printConfigHelp();
    return;
  }

  const configPath = getTapplackConfigPath();

  if (command === 'path' || command === '--path') {
    stdout.write(`${configPath}\n`);
    return;
  }

  if (command === 'init' || command === '--init') {
    const force = args.includes('--force') || args.includes('-f');
    if (existsSync(configPath) && !force) {
      stdout.write(
        `${paint('WRN', 'bold', 'yellow')} config already exists at ${configPath}\n` +
          `${paint('     use `tapplack config init --force` to replace it with the template', 'dim')}\n`,
      );
      return;
    }
    resetTapplackConfig(configPath);
    stdout.write(
      `${paint('OK', 'bold', 'brightGreen')} wrote template to ${paint(configPath, 'bold')}\n`,
    );
    return;
  }

  if (command === 'edit' || command === '--edit' || command === 'open') {
    if (!existsSync(configPath)) loadTapplackConfig();
    editConfig(configPath);
    return;
  }

  const loaded = loadTapplackConfig();
  if (loaded.created) {
    stdout.write(
      `${paint('OK', 'bold', 'brightGreen')} created default config at ${paint(
        loaded.path,
        'bold',
      )}\n\n`,
    );
  }

  if (!command) {
    if (stdout.isTTY && !tuiActive) {
      await configMenu();
    } else if (stdout.isTTY && tuiActive) {
      stdout.write(
        `${paint('hint', 'dim')} Interactive config is not available in full-screen TUI mode.\n` +
          `Edit ${paint(configPath, 'bold')} directly.\n\n`,
      );
    } else {
      printConfig(loaded.config, loaded.path);
    }
    return;
  }

  switch (command) {
    case 'show':
    case '--show':
      printConfig(loaded.config, loaded.path);
      return;

    case 'get':
    case '--get':
      getValue(args[1]);
      return;

    case 'set':
    case '--set':
      setValue(args[1], args.slice(2));
      return;

    case 'key':
      await providerKeyCommand(args.slice(1));
      return;

    case 'model':
      await modelCommand(args.slice(1));
      return;

    case 'provider':
      await roleProviderCommand(args.slice(1));
      return;

    case 'workspace':
      await workspaceCommand(args.slice(1));
      return;

    case 'skill':
    case 'skills':
      skillsCommand(args.slice(1));
      return;

    default:
      throw new Error(
        `Unknown config command "${command}". Run \`tapplack config --help\` for usage.`,
      );
  }
}

function printConfigHelp(): void {
  stdout.write(
    `${box(
      'TAPPLACK CONFIG',
      [
        `${paint('tapplack config', 'bold', 'cyan')}                 show config (interactive on a TTY)`,
        `${paint('tapplack config path', 'bold', 'cyan')}            print the active config path`,
        `${paint('tapplack config show', 'bold', 'cyan')}            print a masked summary`,
        `${paint('tapplack config init [--force]', 'bold', 'cyan')}  create / reset the JSON template`,
        `${paint('tapplack config edit', 'bold', 'cyan')}            open the file in $EDITOR / notepad`,
        `${paint('tapplack config get <key>', 'bold', 'cyan')}       read one dotted key`,
        `${paint('tapplack config set <key> <value>', 'bold', 'cyan')}  update one dotted key`,
        '',
        `${paint('tapplack config key <provider> [key]', 'bold', 'cyan')}    set an API key (masked input)`,
        `${paint('tapplack config model <target> [model]', 'bold', 'cyan')}  set provider or agent model`,
        `${paint('tapplack config provider <agent> [id]', 'bold', 'cyan')}   set an agent primary provider`,
        `${paint('tapplack config workspace [path]', 'bold', 'cyan')}        show / set workspace path`,
        `${paint('tapplack config skill ...', 'bold', 'cyan')}              manage third-party skills`,
        '',
        paint('Examples', 'bold', 'blue'),
        '  tapplack config key gemini',
        '  tapplack config model gemini gemini-2.5-pro',
        '  tapplack config provider cto anthropic',
        '  tapplack config set agents.cto.fallback anthropic,groq',
        '  tapplack config set mode multi',
        '  tapplack config set singleAgent assistant',
        '  tapplack config set workflowOrder ceo,cto,senior_engineer,qa_reviewer',
        '  tapplack config set runtime.workspaceDir ./work',
        '  tapplack config set agents.assistant.skills pdf,commit',
        '  tapplack config set agents.assistant.skillMode manual',
        '  tapplack config skill add pdf --path ~/.tapplack/skills/pdf',
        '',
        paint('Run `tapplack config` with no arguments for the interactive agent/skill editor.', 'dim'),
        paint('Custom agents live under `agents.<id>` in the JSON.', 'dim'),
        paint('Built-in ids: assistant, ceo, researcher, cto, senior_engineer, qa_reviewer.', 'dim'),
        `${paint('env overrides', 'bold', 'blue')}: GEMINI_API_KEY, ROLE_CEO_PROVIDER, ROLE_ASSISTANT_SKILL_MODE, ... win when set.`,
      ],
      { tone: 'cyan' },
    )}\n`,
  );
}

function listAgentIds(config: TapplackGlobalConfig): string[] {
  const ordered = [
    config.singleAgent,
    ...config.workflowOrder,
    ...(config.finalAgent ? [config.finalAgent] : []),
    ...Object.keys(config.agents),
  ];
  return [...new Set(ordered)].filter((id) => Boolean(config.agents[id]));
}

function printConfig(config: TapplackGlobalConfig, path: string): void {
  const width = contentWidth(104);
  const inner = width - 4;
  const masked = maskConfigSecrets(config);
  const providerColumns = { id: 12, status: 8, key: 18 };
  const modelWidth = Math.max(18, inner - providerColumns.id - providerColumns.status - providerColumns.key - 3);
  const providerLines: string[] = [
    paint(
      `${padVisible('PROVIDER', providerColumns.id)} ${padVisible(
        'STATUS',
        providerColumns.status,
      )} ${padVisible('API KEY', providerColumns.key)} MODEL`,
      'dim',
    ),
  ];

  for (const id of PROVIDER_IDS) {
    const provider = masked.providers[id] ?? {};
    const env = providerEnvOverride(id);
    const ready = isProviderReady(id, config);
    const keyText = env
      ? `${maskSecret(env)} ${paint('env', 'dim')}`
      : maskSecret(provider.apiKey);
    providerLines.push(
      `${padVisible(id, providerColumns.id)} ${padVisible(
        statusBadge(ready ? 'READY' : 'NO KEY'),
        providerColumns.status,
      )} ${padVisible(truncateVisible(keyText, providerColumns.key), providerColumns.key)} ${truncateVisible(
        provider.model ?? '(default)',
        modelWidth,
      )}`,
    );
  }

  const roleLines: string[] = [];
  for (const id of listAgentIds(config)) {
    const role = config.agents[id];
    if (!role) continue;
    const providerId = role.provider ?? config.defaultProvider;
    const provider = config.providers[providerId] as TapplackProviderSettings | undefined;
    const model = role.model ?? provider?.model ?? '(default)';
    const fallback = role.fallback?.join(` ${arrow()} `) || '(none)';
    const state = role.enabled === false ? ` ${paint('(disabled)', 'dim')}` : '';
    roleLines.push(
      `${roleBadge(id)} ${paint(providerId, 'brightCyan')} ${paint(dot(), 'dim')} ${truncateVisible(
        model,
        Math.max(12, inner - 34),
      )}${state}`,
    );
    roleLines.push(`${paint('  fallback', 'dim')} ${fallback}`);
  }

  const skillLines: string[] = [];
  const declaredSkills = Object.entries(config.skills).sort(([a], [b]) => a.localeCompare(b));
  if (declaredSkills.length === 0) {
    skillLines.push(
      `${paint('none declared', 'dim')} ${dot()} drop ${paint('~/.tapplack/skills/<id>/SKILL.md', 'bold')} or use ${paint('tapplack config skill add', 'bold')}`,
    );
  } else {
    for (const [id, skill] of declaredSkills) {
      const state = skill.enabled === false ? ` ${paint('(disabled)', 'dim')}` : '';
      const source = skill.path ?? (skill.instructions ? 'inline instructions' : 'metadata only');
      skillLines.push(`${paint(id, 'bold', 'cyan')} ${dot()} ${source}${state}`);
      if (skill.description) skillLines.push(`  ${truncateVisible(skill.description, inner - 4)}`);
    }
  }

  const skillBindings = Object.values(config.agents)
    .filter((agent) => (agent.skillMode && agent.skillMode !== 'off') || (agent.skills?.length ?? 0) > 0)
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''));
  if (skillBindings.length > 0) {
    if (declaredSkills.length > 0) skillLines.push('');
    for (const agent of skillBindings) {
      const mode = agent.skillMode ?? 'off';
      const pinned = agent.skills?.join(', ') || '(none)';
      skillLines.push(
        `${paint(agent.title ?? 'agent', 'dim')} ${dot()} ${paint(mode, mode === 'auto' ? 'yellow' : 'green')} ${dot()} ${pinned}`,
      );
    }
  }

  const endpointLines = PROVIDER_IDS.map((id) => {
    const provider = config.providers[id] as TapplackProviderSettings | undefined;
    return `${paint(padVisible(id, 12), 'dim')} ${provider?.baseUrl ?? '(built in)'}`;
  });

  const runtime = config.runtime;
  const blocks = [
    box(
      `TAPPLACK AGENT ${dot()} GLOBAL CONFIG`,
      [
        ...keyValueLines('path', path, width, 8),
        ...keyValueLines('source', `global JSON ${dot()} env vars override when set`, width, 8),
        ...keyValueLines('mode', config.mode === 'single' ? 'single agent' : 'multi agent', width, 8),
        ...keyValueLines('single agent', config.singleAgent, width, 8),
        ...keyValueLines('final agent', config.finalAgent ?? '(none)', width, 8),
        ...keyValueLines(
          'workflow',
          config.workflowOrder.join(` ${arrow()} `) || '(none)',
          width,
          8,
        ),
        ...keyValueLines('default', `${config.defaultProvider} provider`, width, 8),
        ...keyValueLines(
          'company',
          `${config.company.name} ${unicodeEnabled() ? '—' : '-'} ${config.company.tagline}`,
          width,
          8,
        ),
      ],
      { width, tone: 'brightMagenta' },
    ),
    '',
    box('PROVIDERS', providerLines, { width, tone: 'cyan' }),
    '',
    box('AGENT ROUTING', roleLines, { width, tone: 'blue' }),
    '',
    box('SKILLS', skillLines, { width, tone: 'magenta' }),
    '',
    box('ENDPOINTS', endpointLines, { width, tone: 'gray' }),
    '',
    box(
      'RUNTIME',
      [
        ...keyValueLines('log level', runtime.logLevel, width, 15),
        ...keyValueLines('workspace', runtime.workspaceDir, width, 15),
        ...keyValueLines('runs dir', runtime.runsDir, width, 15),
        ...keyValueLines('request timeout', `${runtime.requestTimeoutMs}ms`, width, 15),
        ...keyValueLines('retry attempts', String(runtime.retryAttempts), width, 15),
        ...keyValueLines('max tool rounds', String(runtime.maxToolRounds), width, 15),
        ...keyValueLines(
          'network tools',
          runtime.allowNetworkTools ? 'enabled' : 'disabled',
          width,
          15,
        ),
      ],
      { width, tone: 'green' },
    ),
    '',
    paint(
      `Edit with \`tapplack config edit\` ${dot()} set keys with \`tapplack config key <provider>\``,
      'dim',
    ),
  ];

  stdout.write(`${blocks.join('\n')}\n`);
}

function getValue(rawKey: string | undefined): void {
  if (!rawKey) {
    printConfig(loadTapplackConfig({ fresh: true }).config, getTapplackConfigPath());
    return;
  }
  const key = normalizeKey(rawKey);
  const { config, path } = loadTapplackConfig({ fresh: true });
  const value = getConfigAtPath(config, key);
  if (value === undefined) {
    throw new Error(`Unknown config key: ${key}`);
  }

  const display = isSecretPath(key)
    ? maskSecret(typeof value === 'string' ? value : String(value))
    : formatValue(value, key);
  stdout.write(`${paint(key, 'bold', 'cyan')} = ${display}\n${paint(`config: ${path}`, 'dim')}\n`);
}

function setValue(rawKey: string | undefined, rawValue: string[]): void {
  if (!rawKey) throw new Error('Usage: tapplack config set <key> <value>');
  const key = normalizeKey(rawKey);
  const value = rawValue.join(' ').trim();
  if (value.length === 0 && !isSecretPath(key)) {
    throw new Error(`Missing value for ${key}`);
  }

  const { config, path } = loadTapplackConfig();
  const coerced = coerceValue(key, value);
  ensureContainers(config, key);
  setConfigAtPath(config, key, coerced);
  saveTapplackConfig(config, path);
  printUpdate(key, coerced);
}

/** Create intermediate objects for keys that can be declared on demand. */
function ensureContainers(config: TapplackGlobalConfig, key: string): void {
  const parts = key.split('.');
  if (parts[0] === 'skills' && parts.length === 3 && parts[1] && isSkillId(parts[1])) {
    config.skills[parts[1]] ??= {};
  }
}

async function providerKeyCommand(args: string[]): Promise<void> {
  const providerId = args[0];
  if (!providerId) {
    throw new Error(`Usage: tapplack config key <provider> [key]\nProviders: ${PROVIDER_IDS.join(', ')}`);
  }
  if (!isProviderId(providerId)) {
    throw new Error(`Unknown provider "${providerId}". Providers: ${PROVIDER_IDS.join(', ')}`);
  }

  const inline = args.slice(1).join(' ').trim();
  const key = inline.length > 0
    ? inline
    : await promptSecret(`${paint(`${providerId} API key`, 'bold', 'cyan')} ${paint('(input hidden)', 'dim')}: `);

  if (key.trim().length === 0) throw new Error('API key was empty; nothing changed');
  const { config, path } = loadTapplackConfig();
  config.providers[providerId] = { ...config.providers[providerId], apiKey: key.trim() };
  saveTapplackConfig(config, path);
  printUpdate(`providers.${providerId}.apiKey`, key.trim());
}

async function modelCommand(args: string[]): Promise<void> {
  const { config, path } = loadTapplackConfig();
  const target = args[0];
  const agentIds = listAgentIds(config);
  if (!target) {
    throw new Error(
      `Usage: tapplack config model <provider|agent> [model]\nAgents: ${agentIds.join(', ')}`,
    );
  }

  const key = isProviderId(target)
    ? `providers.${target}.model`
    : agentIds.includes(target)
      ? `agents.${target}.model`
      : null;
  if (!key) {
    throw new Error(
      `Unknown model target "${target}". Use a provider id (${PROVIDER_IDS.join(', ')}) or an agent id (${agentIds.join(', ')}).`,
    );
  }

  const inline = args.slice(1).join(' ').trim();
  if (inline.length === 0) {
    const current = getConfigAtPath(config, key);
    stdout.write(`${paint(key, 'bold', 'cyan')} = ${formatValue(current, key)}\n`);
    return;
  }

  setConfigAtPath(config, key, inline);
  saveTapplackConfig(config, path);
  printUpdate(key, inline);
}

async function roleProviderCommand(args: string[]): Promise<void> {
  const { config, path } = loadTapplackConfig();
  const roleId = args[0];
  const agentIds = listAgentIds(config);
  if (!roleId) {
    throw new Error(
      `Usage: tapplack config provider <agent> [provider]\nAgents: ${agentIds.join(', ')}`,
    );
  }
  if (!agentIds.includes(roleId)) {
    throw new Error(`Unknown agent "${roleId}". Agents: ${agentIds.join(', ')}`);
  }

  const inline = args.slice(1).join(' ').trim();
  if (inline.length === 0) {
    stdout.write(
      `${paint(`agents.${roleId}.provider`, 'bold', 'cyan')} = ${config.agents[roleId]?.provider ?? '(unknown)'}\n`,
    );
    return;
  }
  if (!isProviderId(inline)) {
    throw new Error(`Unknown provider "${inline}". Providers: ${PROVIDER_IDS.join(', ')}`);
  }

  const agent = config.agents[roleId];
  if (!agent) throw new Error(`Unknown agent "${roleId}". Agents: ${agentIds.join(', ')}`);
  agent.provider = inline;
  saveTapplackConfig(config, path);
  printUpdate(`agents.${roleId}.provider`, inline);
}

async function workspaceCommand(args: string[]): Promise<void> {
  const inline = args.join(' ').trim();
  const { config, path } = loadTapplackConfig();
  if (inline.length === 0) {
    stdout.write(`${paint('runtime.workspaceDir', 'bold', 'cyan')} = ${config.runtime.workspaceDir}\n`);
    return;
  }
  config.runtime.workspaceDir = inline;
  saveTapplackConfig(config, path);
  printUpdate('runtime.workspaceDir', inline);
}

function editConfig(path: string): void {
  const editor =
    process.env['VISUAL']?.trim() ||
    process.env['EDITOR']?.trim() ||
    (process.platform === 'win32' ? 'notepad' : 'vi');

  const result = spawnSync(`${editor} "${path}"`, { stdio: 'inherit', shell: true });

  if (result.error) {
    throw new Error(`Could not launch editor "${editor}": ${result.error.message}`);
  }

  try {
    const loaded = loadTapplackConfig({ fresh: true });
    stdout.write(
      `${paint('OK', 'bold', 'brightGreen')} config reloaded from ${paint(loaded.path, 'bold')}\n`,
    );
  } catch (error) {
    if (error instanceof ConfigError) {
      stdout.write(
        `${paint('ERR', 'bold', 'brightRed')} the edited file is not valid: ${error.message}\n` +
          `${paint('     fix the JSON, then run `tapplack config edit` again', 'dim')}\n`,
      );
      return;
    }
    throw error;
  }
}

/**
 * Interactive config editor. Pass an existing readline interface to reuse the
 * REPL (the menu then does not close it).
 */
export async function configMenu(
  existing?: ReturnType<typeof createInterface>,
): Promise<void> {
  const rl =
    existing ?? createInterface({ input: stdin, output: stdout, terminal: Boolean(stdout.isTTY) });
  const ownsRl = existing === undefined;

  try {
    for (;;) {
      const { config, path } = loadTapplackConfig();
      stdout.write(
        `\n${box(
          'CONFIG MENU',
          [
            `${paint('1', 'bold', 'cyan')}  Show configuration`,
            `${paint('2', 'bold', 'cyan')}  Set provider API key`,
            `${paint('3', 'bold', 'cyan')}  Set provider model`,
            `${paint('4', 'bold', 'cyan')}  Set agent primary provider`,
            `${paint('5', 'bold', 'cyan')}  Set workspace path`,
            `${paint('6', 'bold', 'cyan')}  Edit JSON in ${process.env['EDITOR'] || 'default editor'}`,
            `${paint('7', 'bold', 'cyan')}  Print config path`,
            `${paint('8', 'bold', 'cyan')}  Configure an agent (provider, model, tools, skills, prompt)`,
            `${paint('9', 'bold', 'cyan')}  Manage skills (list / attach / mode)`,
            `${paint('q', 'bold', 'cyan')}  Exit`,
            '',
            `${paint('path', 'dim')} ${path}`,
            `${paint('default provider', 'dim')} ${config.defaultProvider}`,
          ],
          { tone: 'magenta' },
        )}\n`,
      );

      const choice = (await rl.question(paint('config › ', 'bold', 'magenta'))).trim().toLowerCase();
      if (!choice || choice === 'q' || choice === 'quit' || choice === 'exit') break;

      if (choice === '1') {
        printConfig(config, path);
      } else if (choice === '2') {
        const provider = await askProvider(rl);
        if (!provider) continue;
        rl.pause();
        let secret = '';
        try {
          secret = await promptSecret(
            `${paint(`${provider} API key`, 'bold', 'cyan')} ${paint('(input hidden, blank keeps current)', 'dim')}: `,
          );
        } finally {
          rl.resume();
        }
        if (!secret) continue;
        config.providers[provider] = { ...config.providers[provider], apiKey: secret };
        saveTapplackConfig(config, path);
        printUpdate(`providers.${provider}.apiKey`, secret);
      } else if (choice === '3') {
        const target = (await rl.question('Provider id or agent id: ')).trim().toLowerCase();
        const agentIds = listAgentIds(config);
        const key = isProviderId(target)
          ? `providers.${target}.model`
          : agentIds.includes(target)
            ? `agents.${target}.model`
            : null;
        if (!key) {
          stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown target "${target}"\n`);
          continue;
        }
        const model = (await rl.question('Model id (blank to clear): ')).trim();
        setConfigAtPath(config, key, model);
        saveTapplackConfig(config, path);
        printUpdate(key, model);
      } else if (choice === '4') {
        const agentIds = listAgentIds(config);
        const role = (await rl.question(`Agent id (${agentIds.join(', ')}): `)).trim().toLowerCase();
        if (!agentIds.includes(role)) {
          stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown agent "${role}"\n`);
          continue;
        }
        const provider = await askProvider(rl);
        if (!provider) continue;
        const agent = config.agents[role];
        if (!agent) continue;
        agent.provider = provider;
        saveTapplackConfig(config, path);
        printUpdate(`agents.${role}.provider`, provider);
      } else if (choice === '5') {
        const workspace = (await rl.question('Workspace path: ')).trim();
        if (!workspace) continue;
        config.runtime.workspaceDir = workspace;
        saveTapplackConfig(config, path);
        printUpdate('runtime.workspaceDir', workspace);
      } else if (choice === '6') {
        if (ownsRl) {
          rl.close();
          editConfig(path);
          return;
        }
        rl.pause();
        try {
          editConfig(path);
        } finally {
          rl.resume();
        }
      } else if (choice === '7') {
        stdout.write(`${path}\n`);
      } else if (choice === '8') {
        await configureAgent(rl);
      } else if (choice === '9') {
        await manageSkills(rl);
      } else {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown choice "${choice}"\n`);
      }
    }
  } finally {
    if (ownsRl) rl.close();
  }
}

async function configureAgent(rl: ReturnType<typeof createInterface>): Promise<void> {
  const initial = loadTapplackConfig().config;
  const agentIds = listAgentIds(initial);
  const id = (await rl.question(`Agent id (${agentIds.join(', ')}): `)).trim().toLowerCase();
  if (!agentIds.includes(id)) {
    stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown agent "${id}"\n`);
    return;
  }

  for (;;) {
    const { config, path } = loadTapplackConfig();
    const agent = config.agents[id];
    if (!agent) return;
    const skillIds = availableSkillIds(config);

    stdout.write(
      `\n${box(
        `AGENT ${id}`,
        [
          `${paint('title', 'dim')}       ${agent.title ?? id}`,
          `${paint('provider', 'dim')}    ${agent.provider ?? config.defaultProvider}`,
          `${paint('model', 'dim')}       ${agent.model ?? '(provider default)'}`,
          `${paint('tools', 'dim')}       ${agent.tools?.join(', ') || '(none)'}`,
          `${paint('skills', 'dim')}      ${agent.skills?.join(', ') || '(none)'}`,
          `${paint('skill mode', 'dim')}  ${agent.skillMode ?? 'off'} ${paint('(off | manual | auto)', 'dim')}`,
          `${paint('temperature', 'dim')} ${agent.temperature ?? 0.2}`,
          `${paint('enabled', 'dim')}     ${agent.enabled === false ? 'no' : 'yes'}`,
          '',
          `${paint('1', 'bold', 'cyan')} provider  ${paint('2', 'bold', 'cyan')} model  ${paint('3', 'bold', 'cyan')} tools  ${paint('4', 'bold', 'cyan')} skills  ${paint('5', 'bold', 'cyan')} skill mode`,
          `${paint('6', 'bold', 'cyan')} prompt    ${paint('7', 'bold', 'cyan')} temperature  ${paint('8', 'bold', 'cyan')} enabled  ${paint('9', 'bold', 'cyan')} autoApply  ${paint('b', 'bold', 'cyan')} back`,
          '',
          `${paint('path', 'dim')} ${path}`,
        ],
        { tone: 'blue' },
      )}\n`,
    );

    const field = (await rl.question(paint('field › ', 'bold', 'magenta'))).trim().toLowerCase();
    if (!field || ['b', 'back', 'q', 'exit'].includes(field)) return;

    const save = (): void => {
      saveTapplackConfig(config, path);
    };

    if (field === '1') {
      const provider = await askProvider(rl);
      if (!provider) continue;
      agent.provider = provider;
      save();
      printUpdate(`agents.${id}.provider`, provider);
    } else if (field === '2') {
      const model = (await rl.question('Model id (blank clears): ')).trim();
      agent.model = model || undefined;
      save();
      printUpdate(`agents.${id}.model`, model);
    } else if (field === '3') {
      const raw = (await rl.question(`Tools, comma separated (${TOOL_NAMES.join(', ')}): `)).trim();
      const tools = raw
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      const invalid = tools.filter((name) => !isToolName(name));
      if (invalid.length > 0) {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown tools: ${invalid.join(', ')}\n`);
        continue;
      }
      agent.tools = [
        ...new Set(tools.filter((name): name is ToolName => isToolName(name))),
      ];
      save();
      printUpdate(`agents.${id}.tools`, agent.tools);
    } else if (field === '4') {
      stdout.write(
        `${paint('available', 'dim')} ${skillIds.length > 0 ? skillIds.join(', ') : '(none — register one from the skills menu)'}\n`,
      );
      const raw = (await rl.question('Skills, comma separated (blank clears): ')).trim();
      const ids = raw
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      const invalid = ids.filter((skillId) => !isSkillId(skillId));
      if (invalid.length > 0) {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} invalid skill ids: ${invalid.join(', ')}\n`);
        continue;
      }
      agent.skills = [...new Set(ids)];
      if (agent.skills.length > 0 && (agent.skillMode ?? 'off') === 'off') agent.skillMode = 'manual';
      save();
      printUpdate(`agents.${id}.skills`, agent.skills);
    } else if (field === '5') {
      const mode = (await rl.question(`Skill mode (${SKILL_MODES.join(', ')}): `))
        .trim()
        .toLowerCase();
      if (!isSkillMode(mode)) {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} skill mode must be off | manual | auto\n`);
        continue;
      }
      agent.skillMode = mode;
      save();
      printUpdate(`agents.${id}.skillMode`, mode);
      if (mode === 'auto') {
        stdout.write(
          `${paint('note', 'dim')} auto adds a catalogue and a use_skill tool; it can spend extra rounds.\n`,
        );
      }
    } else if (field === '6') {
      const prompt = (await rl.question('Prompt (blank clears, multi-line not supported here): ')).trim();
      agent.prompt = prompt || undefined;
      save();
      printUpdate(`agents.${id}.prompt`, prompt ? truncateVisible(prompt, 60) : '(cleared)');
    } else if (field === '7') {
      const raw = (await rl.question('Temperature 0..2: ')).trim();
      const temperature = Number(raw);
      if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} temperature must be between 0 and 2\n`);
        continue;
      }
      agent.temperature = temperature;
      save();
      printUpdate(`agents.${id}.temperature`, temperature);
    } else if (field === '8') {
      const raw = (await rl.question('Enabled? (yes/no): ')).trim().toLowerCase();
      let enabled: boolean;
      try {
        enabled = parseBoolean(raw);
      } catch {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} expected yes/no\n`);
        continue;
      }
      agent.enabled = enabled;
      save();
      printUpdate(`agents.${id}.enabled`, enabled);
    } else if (field === '9') {
      const raw = (await rl.question('Auto apply actions? (yes/no): ')).trim().toLowerCase();
      let autoApply: boolean;
      try {
        autoApply = parseBoolean(raw);
      } catch {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} expected yes/no\n`);
        continue;
      }
      agent.autoApply = autoApply;
      save();
      printUpdate(`agents.${id}.autoApply`, autoApply);
    } else {
      stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown field "${field}"\n`);
    }
  }
}

async function manageSkills(rl: ReturnType<typeof createInterface>): Promise<void> {
  for (;;) {
    stdout.write(`\n${renderSkills(loadCompanyConfig())}\n`);
    stdout.write(
      `${paint('1', 'bold', 'cyan')} register from path  ${paint('2', 'bold', 'cyan')} register inline  ${paint('3', 'bold', 'cyan')} attach  ${paint('4', 'bold', 'cyan')} set mode  ${paint('5', 'bold', 'cyan')} remove  ${paint('b', 'bold', 'cyan')} back\n`,
    );

    const choice = (await rl.question(paint('skills › ', 'bold', 'magenta'))).trim().toLowerCase();
    if (!choice || ['b', 'back', 'q', 'exit'].includes(choice)) return;

    try {
      if (choice === '1') {
        const id = (await rl.question('Skill id: ')).trim().toLowerCase();
        const skillPath = (await rl.question('Path to SKILL.md or skill directory: ')).trim();
        if (!skillPath) continue;
        addSkillFromPath(id, skillPath);
      } else if (choice === '2') {
        const id = (await rl.question('Skill id: ')).trim().toLowerCase();
        const instructions = (await rl.question('Instructions (one line): ')).trim();
        const description = (await rl.question('Description (optional): ')).trim();
        addInlineSkill(id, instructions, description || undefined);
      } else if (choice === '3') {
        const agent = (await rl.question('Agent id: ')).trim().toLowerCase();
        const skill = (await rl.question('Skill id: ')).trim().toLowerCase();
        bindSkill(agent, skill, true);
      } else if (choice === '4') {
        const agent = (await rl.question('Agent id: ')).trim().toLowerCase();
        const mode = (await rl.question(`Skill mode (${SKILL_MODES.join(', ')}): `))
          .trim()
          .toLowerCase();
        setAgentSkillMode(agent, mode);
      } else if (choice === '5') {
        const id = (await rl.question('Skill id to remove: ')).trim().toLowerCase();
        removeSkill(id);
      } else {
        stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown choice "${choice}"\n`);
      }
    } catch (error) {
      stdout.write(
        `${paint('ERR', 'bold', 'red')} ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  }
}

function availableSkillIds(config: TapplackGlobalConfig): string[] {
  const ids = new Set(Object.keys(config.skills));
  for (const id of Object.keys(loadCompanyConfig().skills)) ids.add(id);
  return [...ids].sort();
}

async function askProvider(rl: ReturnType<typeof createInterface>): Promise<ProviderId | null> {
  const provider = (await rl.question(`Provider id (${PROVIDER_IDS.join(', ')}): `))
    .trim()
    .toLowerCase();
  if (!isProviderId(provider)) {
    stdout.write(`${paint('WRN', 'bold', 'yellow')} unknown provider "${provider}"\n`);
    return null;
  }
  return provider;
}

function normalizeKey(rawKey: string): string {
  const key = rawKey.trim();
  const parts = key.split('.').filter(Boolean);

  if (parts.length === 2) {
    const [target, field] = parts;
    if (target && isProviderId(target) && ['apiKey', 'model', 'baseUrl'].includes(field ?? '')) {
      return `providers.${target}.${field}`;
    }
    if (target && isAgentId(target) && AGENT_FIELDS.has(field ?? '')) {
      return `agents.${target}.${field}`;
    }
  }

  // Backwards compatibility: `roles.ceo.provider` maps to `agents.ceo.provider`.
  if (
    parts.length === 3 &&
    parts[0] === 'roles' &&
    parts[1] &&
    isAgentId(parts[1]) &&
    AGENT_FIELDS.has(parts[2] ?? '')
  ) {
    return `agents.${parts[1]}.${parts[2]}`;
  }

  return key;
}

function coerceValue(key: string, raw: string): unknown {
  const value = raw.trim();

  // v0.2026.2 feature settings use dotted paths such as
  // `features.delegation.enabled`. Coerce by leaf name.
  if (key.startsWith('features.')) {
    const leaf = key.split('.').pop() ?? '';
    if (
      ['enabled', 'verify', 'dedupe', 'skipSimple', 'independentVerification'].includes(leaf)
    ) {
      if (value === 'true') return true;
      if (value === 'false') return false;
      throw new Error(`${key} must be true | false`);
    }
    if (
      [
        'maxEntries',
        'maxAgeDays',
        'contextChars',
        'maxDepth',
        'maxCalls',
        'maxQuestions',
        'maxOptions',
        'timeoutMs',
      ].includes(leaf)
    ) {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 0) {
        throw new Error(`${key} must be a non-negative integer`);
      }
      return number;
    }
    if (leaf === 'defaultAnswer' || leaf === 'path') return value;
  }

  if (key === 'defaultProvider') {
    if (!isProviderId(value)) throw new Error(`Unknown provider "${value}"`);
    return value;
  }

  if (key === 'version') {
    const version = Number(value);
    if (!Number.isFinite(version) || version < 1) throw new Error('version must be a positive number');
    return version;
  }

  if (key === 'mode') {
    if (!isAgentMode(value)) throw new Error('mode must be single | multi');
    return value;
  }

  if (key === 'singleAgent') {
    const { config } = loadTapplackConfig();
    if (!Object.prototype.hasOwnProperty.call(config.agents, value)) {
      throw new Error(`Unknown agent "${value}". Agents: ${Object.keys(config.agents).join(', ')}`);
    }
    return value;
  }

  if (key === 'finalAgent') {
    if (value.length === 0) return null;
    const { config } = loadTapplackConfig();
    if (!Object.prototype.hasOwnProperty.call(config.agents, value)) {
      throw new Error(`Unknown agent "${value}". Agents: ${Object.keys(config.agents).join(', ')}`);
    }
    return value;
  }

  if (key === 'workflowOrder') {
    const { config } = loadTapplackConfig();
    const ids = value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const invalid = ids.filter((id) => !Object.prototype.hasOwnProperty.call(config.agents, id));
    if (invalid.length > 0) {
      throw new Error(
        `Unknown agent ids: ${invalid.join(', ')}. Agents: ${Object.keys(config.agents).join(', ')}`,
      );
    }
    return [...new Set(ids)];
  }

  const providerMatch = /^providers\.([^.]+)\.(apiKey|model|baseUrl)$/.exec(key);
  if (providerMatch) {
    const [, id, field] = providerMatch;
    if (!isProviderId(id)) throw new Error(`Unknown provider "${id}"`);
    if (field === 'apiKey') {
      if (value.length === 0) throw new Error('API key cannot be empty; use `tapplack config key` to set it');
      return value;
    }
    return value;
  }

  const agentMatch = /^agents\.([^.]+)\.([A-Za-z]+)$/.exec(key);
  if (agentMatch) {
    const [, id, field] = agentMatch;
    if (!id || !isAgentId(id)) throw new Error(`Unknown agent "${id}"`);
    if (!field || !AGENT_FIELDS.has(field)) throw new Error(`Unknown agent field "${field}"`);

    if (field === 'provider') {
      if (!isProviderId(value)) throw new Error(`Unknown provider "${value}"`);
      return value;
    }
    if (field === 'fallback') {
      if (value.length === 0) return [];
      const ids = value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      const invalid = ids.filter((id) => !isProviderId(id));
      if (invalid.length > 0) throw new Error(`Unknown provider ids: ${invalid.join(', ')}`);
      return [...new Set(ids)];
    }
    if (field === 'tools') {
      if (value.length === 0) return [];
      const names = value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      const invalid = names.filter((name) => !isToolName(name));
      if (invalid.length > 0) {
        throw new Error(`Unknown tools: ${invalid.join(', ')}. Valid: ${TOOL_NAMES.join(', ')}`);
      }
      return [...new Set(names)];
    }
    if (field === 'enabled') return parseBoolean(value);
    if (field === 'autoApply') return parseBoolean(value);
    if (field === 'skillMode') {
      if (!isSkillMode(value)) throw new Error('skillMode must be off | manual | auto');
      return value as SkillMode;
    }
    if (field === 'skills') {
      if (value.length === 0) return [];
      const ids = value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
      const invalid = ids.filter((id) => !isSkillId(id));
      if (invalid.length > 0) {
        throw new Error(
          `Invalid skill ids: ${invalid.join(', ')}. Use lowercase letters, numbers, "_" or "-".`,
        );
      }
      return [...new Set(ids)];
    }
    if (field === 'temperature') {
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0 || number > 2) {
        throw new Error('temperature must be between 0 and 2');
      }
      return number;
    }
    if (
      field === 'maxTokens' ||
      field === 'contextBudget' ||
      field === 'tokenBudget' ||
      field === 'skillBudget'
    ) {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) throw new Error(`${key} must be a positive number`);
      return Math.round(number);
    }
    if (field === 'reportsTo') {
      if (value.length === 0 || value.toLowerCase() === 'null' || value === '-') return null;
      if (!isAgentId(value)) throw new Error(`reportsTo must be an agent id or null`);
      return value;
    }
    return value;
  }

  const skillMatch = /^skills\.([^.]+)\.(name|description|instructions|path|enabled)$/.exec(key);
  if (skillMatch) {
    const [, id, field] = skillMatch;
    if (!id || !isSkillId(id)) throw new Error(`Invalid skill id "${id}"`);
    if (field === 'enabled') return parseBoolean(value);
    return value;
  }

  if (key === 'runtime.allowNetworkTools') {
    return parseBoolean(value);
  }

  if (key === 'runtime.logLevel') {
    if (!isLogLevel(value)) throw new Error('logLevel must be debug | info | warn | error | silent');
    return value;
  }

  if (key.startsWith('runtime.') && NUMERIC_RUNTIME_KEYS.has(key.slice('runtime.'.length))) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) throw new Error(`${key} must be a positive number`);
    return number;
  }

  const allowedRuntimeStrings = new Set(['runtime.workspaceDir', 'runtime.runsDir']);
  if (allowedRuntimeStrings.has(key)) {
    if (value.length === 0) throw new Error(`${key} cannot be empty`);
    return value;
  }

  if (['company.name', 'company.tagline', 'company.mission'].includes(key)) {
    if (value.length === 0) throw new Error(`${key} cannot be empty`);
    return value;
  }

  throw new Error(
    `Unknown config key "${key}". Read values with \`tapplack config get\`, or edit the JSON directly.`,
  );
}

function parseBoolean(value: string): boolean {
  const normalized = value.toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  throw new Error('expected true/false (or 1/0, yes/no, on/off)');
}

function printUpdate(key: string, value: unknown): void {
  const display = isSecretPath(key) ? maskSecret(String(value)) : formatValue(value, key);
  stdout.write(`${paint('OK', 'bold', 'brightGreen')} ${paint(key, 'bold', 'cyan')} = ${display}\n`);
}

function formatValue(value: unknown, key: string): string {
  if (value === undefined) return paint('(not set)', 'dim');
  if (typeof value === 'string') return isSecretPath(key) ? maskSecret(value) : value;
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : paint('(none)', 'dim');
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(
      value,
      (nestedKey, nestedValue: unknown) =>
        typeof nestedValue === 'string' && isSecretPath(nestedKey)
          ? maskSecret(nestedValue)
          : nestedValue,
      2,
    );
  }
  return String(value);
}

function providerEnvOverride(id: string): string | undefined {
  const value = process.env[`${id.toUpperCase()}_API_KEY`]?.trim();
  return value && value.length > 0 ? value : undefined;
}

function isProviderReady(id: string, config: TapplackGlobalConfig): boolean {
  if (id === 'ollama') return true;
  if (providerEnvOverride(id)) return true;
  const key = config.providers[id]?.apiKey?.trim();
  return Boolean(key);
}

async function promptSecret(label: string): Promise<string> {
  if (!stdin.isTTY) {
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      const answer = (await rl.question(label)).trim();
      stdout.write('\n');
      return answer;
    } finally {
      rl.close();
    }
  }

  stdout.write(label);
  return new Promise<string>((resolve, reject) => {
    stdin.setRawMode(true);
    stdin.resume();
    let value = '';

    const cleanup = (): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      if (text.includes('\u0003')) {
        cleanup();
        stdout.write('\n');
        reject(new Error('cancelled'));
        return;
      }
      if (text.includes('\r') || text.includes('\n')) {
        cleanup();
        stdout.write('\n');
        resolve(value.trim());
        return;
      }

      for (const char of text) {
        if (char === '\u007f' || char === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        if (char >= ' ' && char !== '\u007f') {
          value += char;
          stdout.write('*');
        }
      }
    };

    stdin.on('data', onData);
  });
}
