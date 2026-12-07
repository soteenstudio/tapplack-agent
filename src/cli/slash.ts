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
 * Slash-command metadata for the REPL: Tab completion and "did you mean".
 *
 * Kept separate from `main.ts` so the completion logic is testable without a
 * terminal.
 */

export interface SlashCommand {
  command: string;
  description: string;
  subcommands?: string[];
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { command: '/help', description: 'list commands' },
  { command: '/status', description: 'provider routing and readiness' },
  {
    command: '/config',
    description: 'open the interactive agent/skill editor',
    subcommands: ['show', 'get', 'set', 'menu', 'skill', 'key', 'edit', 'init', 'path'],
  },
  {
    command: '/skills',
    description: 'list skills and bind them to agents',
    subcommands: ['list', 'show', 'attach', 'detach', 'mode', 'add', 'remove', 'help'],
  },
  { command: '/apply', description: 'apply or manage the pending human-gate action', subcommands: ['status', 'cancel', 'help'] },
  {
    command: '/view',
    description: 'switch the TUI page',
    subcommands: ['main', 'execution', 'approval', 'logs', 'config', 'menu'],
  },
  {
    command: '/logs',
    description: 'open the log/error inspector or scroll it',
    subcommands: ['top', 'bottom', 'up', 'down'],
  },
  { command: '/menu', description: 'interactive view/shortcut menu' },
  { command: '/next', description: 'next TUI page' },
  { command: '/prev', description: 'previous TUI page' },
  {
    command: '/learn',
    description: 'show or reset local learning on this device',
    subcommands: ['reset'],
  },
  {
    command: '/history',
    description: 'show task outcomes (success/failed/pending + reasons)',
    subcommands: ['clear'],
  },
  { command: '/force', description: 'bypass the intent gate and run a task' },
  { command: '/exit', description: 'quit' },
  { command: '/quit', description: 'quit' },
];

export const SLASH_COMMAND_NAMES = SLASH_COMMANDS.map((entry) => entry.command);

/** Short per-subcommand hints shown in the suggestion list. */
const SUBCOMMAND_DESCRIPTIONS: Record<string, Record<string, string>> = {
  '/config': {
    show: 'print a masked config summary',
    get: 'read one dotted key',
    set: 'update one dotted key',
    menu: 'interactive config menu',
    skill: 'manage third-party skills',
    key: 'set a provider API key',
    edit: 'open the config file in your editor',
    init: 'create / reset the JSON template',
    path: 'print the active config path',
  },
  '/skills': {
    list: 'list skills and agent bindings',
    show: 'show one skill',
    attach: 'pin a skill to an agent',
    detach: 'unpin a skill from an agent',
    mode: 'off | manual | auto',
    add: 'register a custom skill',
    remove: 'remove a custom skill',
    help: 'skills usage',
  },
  '/apply': {
    status: 'inspect the pending action',
    cancel: 'discard the pending action',
    help: 'apply usage',
  },
  '/view': {
    main: 'chat + output',
    execution: 'tool / command runner',
    approval: 'pending human gate',
    logs: 'scrollable log + temp errors',
    config: 'edit config',
    menu: 'shortcuts',
  },
  '/logs': {
    top: 'jump to the oldest line',
    bottom: 'jump to the newest line',
    up: 'scroll to older lines',
    down: 'scroll to newer lines',
  },
  '/history': {
    clear: 'clear the task history',
  },
};

/** One row of the slash-command suggestion list. */
export interface SlashSuggestion {
  /** Full input line this row stands for (what the ghost text is cut from). */
  value: string;
  /** Text shown in the list (command, or just the subcommand). */
  label: string;
  description: string;
  /** What the input becomes on accept; ends in a space when more can follow. */
  completion: string;
}

export interface SlashMenu {
  items: SlashSuggestion[];
  /** The token currently being completed (empty right after a space). */
  partial: string;
}

/**
 * Suggestions for the live input bar. Only active when the line starts with `/`
 * (single line); returns null when there is nothing useful to offer, e.g. the
 * command is complete and takes free-form arguments.
 */
export function slashMenu(line: string): SlashMenu | null {
  if (!line.startsWith('/') || line.includes('\n')) return null;

  if (!/\s/u.test(line)) {
    const lower = line.toLowerCase();
    const matches = SLASH_COMMANDS.filter((entry) => entry.command.startsWith(lower));
    if (matches.length === 0) return null;
    const only = matches[0];
    if (matches.length === 1 && only && only.command === lower && !only.subcommands) return null;
    return {
      partial: line,
      items: matches.map((entry) => ({
        value: entry.command,
        label: entry.command,
        description: entry.description,
        completion: entry.subcommands ? `${entry.command} ` : entry.command,
      })),
    };
  }

  // "/cmd <partial>" — only the first argument is completed.
  const match = /^(\S+)(\s+)(\S*)$/u.exec(line);
  if (!match) return null;
  const entry = SLASH_COMMANDS.find((command) => command.command === (match[1] ?? '').toLowerCase());
  if (!entry?.subcommands) return null;

  const partial = match[3] ?? '';
  const prefix = line.slice(0, line.length - partial.length);
  const lowerPartial = partial.toLowerCase();
  const subs = entry.subcommands.filter((sub) => sub.startsWith(lowerPartial));
  if (subs.length === 0) return null;
  if (subs.length === 1 && subs[0] === lowerPartial) return null;

  return {
    partial,
    items: subs.map((sub) => ({
      value: `${prefix}${sub}`,
      label: sub,
      description: SUBCOMMAND_DESCRIPTIONS[entry.command]?.[sub] ?? '',
      completion: `${prefix}${sub}`,
    })),
  };
}

/**
 * Tokenize a slash-command tail while preserving quoted values.
 *
 * Supports single/double quotes and backslash escaping without invoking a
 * shell, so spaces in skill instructions, descriptions and config values stay
 * inside one argument.
 */
export function tokenizeCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let started = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index] ?? '';

    if (escaped) {
      token += char;
      escaped = false;
      started = true;
      continue;
    }

    if (char === '\\' && input[index + 1] !== undefined) {
      const next = input[index + 1] ?? '';
      if (next === '\\' || next === '"' || next === "'" || /\s/.test(next)) {
        escaped = true;
        continue;
      }
      token += char;
      started = true;
      continue;
    }

    if (quote) {
      if (char === quote) quote = null;
      else token += char;
      started = true;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }

    if (/\s/.test(char)) {
      if (started) {
        tokens.push(token);
        token = '';
        started = false;
      }
      continue;
    }

    token += char;
    started = true;
  }

  if (escaped) token += '\\';
  if (quote) throw new Error(`Unclosed ${quote === '"' ? 'double' : 'single'} quote in command.`);
  if (started) tokens.push(token);
  return tokens;
}

/**
 * Readline completer. Returns full-line replacements, which is what Node's
 * readline expects for both root commands and subcommands.
 */
export function completeSlash(line: string): [string[], string] {
  if (!line.startsWith('/')) return [[], line];

  const parts = line.split(/\s+/);
  const root = parts[0] ?? '';

  if (parts.length <= 1) {
    const hits = SLASH_COMMAND_NAMES.filter((command) => command.startsWith(root));
    return [hits.length > 0 ? hits : [...SLASH_COMMAND_NAMES], line];
  }

  const entry = SLASH_COMMANDS.find((command) => command.command === root);
  if (!entry?.subcommands) return [[], line];

  const partial = parts[parts.length - 1] ?? '';
  const prefix = line.slice(0, Math.max(0, line.length - partial.length));
  const hits = entry.subcommands
    .filter((sub) => sub.startsWith(partial))
    .map((sub) => `${prefix}${sub}`);

  return [
    hits.length > 0 ? hits : entry.subcommands.map((sub) => `${prefix}${sub}`),
    line,
  ];
}

/** Suggest the closest command when the typed root is unknown. */
export function nearestSlashCommand(line: string): string | undefined {
  const root = (line.split(/\s+/)[0] ?? '').toLowerCase();
  if (!root.startsWith('/')) return undefined;
  if (SLASH_COMMAND_NAMES.includes(root)) return undefined;

  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const command of SLASH_COMMAND_NAMES) {
    const distance = editDistance(root, command);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = command;
    }
  }
  return bestDistance <= 3 ? best : undefined;
}

function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[] = Array.from({ length: cols }, (_, j) => j);

  for (let i = 1; i < rows; i += 1) {
    let previous = dp[0] ?? 0;
    dp[0] = i;
    for (let j = 1; j < cols; j += 1) {
      const temp = dp[j] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min((dp[j] ?? 0) + 1, (dp[j - 1] ?? 0) + 1, previous + cost);
      previous = temp;
    }
  }

  return dp[cols - 1] ?? 0;
}