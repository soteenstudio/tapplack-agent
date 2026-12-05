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
    subcommands: ['main', 'execution', 'approval', 'logs', 'menu'],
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
    command: '/history',
    description: 'show task outcomes (success/failed/pending + reasons)',
    subcommands: ['clear'],
  },
  { command: '/force', description: 'bypass the intent gate and run a task' },
  { command: '/exit', description: 'quit' },
  { command: '/quit', description: 'quit' },
];

export const SLASH_COMMAND_NAMES = SLASH_COMMANDS.map((entry) => entry.command);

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
