/**
 * Workspace confinement + command policy.
 *
 * Two hard rules, both enforced here rather than in prompts:
 *   1. Every path resolves inside the workspace root. `..` escapes are rejected.
 *   2. Commands run only from a whitelist of binaries, with shell metacharacters
 *      rejected and no shell interpolation.
 */

import { relative, resolve, sep } from 'node:path';

export class SafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafetyError';
  }
}

/** Resolve `target` under `root`, rejecting any escape attempt. */
export function resolveInsideWorkspace(root: string, target: string): string {
  const rootAbs = resolve(root);
  const targetAbs = resolve(rootAbs, target);

  const rel = relative(rootAbs, targetAbs);
  const escapes = rel.startsWith(`..${sep}`) || rel === '..' || resolve(rel) === rel && !targetAbs.startsWith(rootAbs);

  if (escapes || (rel.length > 0 && !targetAbs.startsWith(rootAbs + sep) && targetAbs !== rootAbs)) {
    throw new SafetyError(`Path "${target}" resolves outside the workspace and was rejected`);
  }
  return targetAbs;
}

/** Relative display path used in tool output and agent transcripts. */
export function toWorkspaceRelative(root: string, absolute: string): string {
  const rel = relative(resolve(root), absolute);
  return rel.length === 0 ? '.' : rel.split(sep).join('/');
}

/* -------------------------------------------------------------------------- */
/* Command policy                                                             */
/* -------------------------------------------------------------------------- */

interface CommandRule {
  /** Human-readable purpose, shown to the model. */
  purpose: string;
  /** Reject if any of these appear as separate args. */
  forbiddenArgs?: string[];
  /** Network-dependent rules are gated behind ALLOW_NETWORK_TOOLS. */
  network?: boolean;
}

/**
 * Allowed binaries. Deliberately small: this is a code workspace, not a shell.
 * Anything not listed is refused with an error the model can read and adapt to.
 */
export const COMMAND_WHITELIST: Readonly<Record<string, CommandRule>> = {
  node: { purpose: 'run a local JS/TS file or --version' },
  pnpm: { purpose: 'package scripts and checks', forbiddenArgs: ['--global', '-g', 'dlx'], network: true },
  npm: { purpose: 'package scripts and checks', forbiddenArgs: ['--global', '-g', 'exec'], network: true },
  npx: { purpose: 'run a local package binary', network: true },
  tsc: { purpose: 'type-check' },
  tsx: { purpose: 'run TypeScript directly' },
  git: {
    purpose: 'version control status/diff/log only',
    forbiddenArgs: ['push', 'reset', 'clean', 'checkout', 'rebase', 'filter-branch', 'gc'],
  },
  ls: { purpose: 'list directory' },
  cat: { purpose: 'print a file' },
  echo: { purpose: 'print text' },
  pwd: { purpose: 'print working directory' },
  head: { purpose: 'first lines of a file' },
  tail: { purpose: 'last lines of a file' },
  wc: { purpose: 'count lines/words' },
  grep: { purpose: 'search file contents' },
  find: { purpose: 'find files' },
};

/**
 * Arguments are passed to `spawn` as an array with `shell: false`, so shell
 * metacharacters are inert — `echo "a; rm -rf /"` prints that literal string.
 * Safety therefore comes from three layers, not from character blocking:
 *   1. the binary whitelist above,
 *   2. no shell, no interpolation, no redirection,
 *   3. a curated env (no API keys) and a confined cwd.
 *
 * We only reject control characters, which would corrupt the run log and can
 * never be legitimate in a CLI argument.
 */
const CONTROL_CHARS = ['\r', '\n', '\0'];

export interface CommandPolicyInput {
  command: string;
  args: string[];
  allowNetwork: boolean;
}

/** Validates a command; returns a normalized argv or throws {@link SafetyError}. */
export function validateCommand(input: CommandPolicyInput): { binary: string; args: string[] } {
  const binary = input.command.trim().toLowerCase();

  if (binary.length === 0) throw new SafetyError('Empty command was rejected');
  if (binary.includes('/') || binary.includes('\\')) {
    throw new SafetyError(`Command "${input.command}" must be a bare binary name from the whitelist`);
  }

  const rule = COMMAND_WHITELIST[binary];
  if (!rule) {
    throw new SafetyError(
      `Command "${binary}" is not whitelisted. Allowed: ${Object.keys(COMMAND_WHITELIST).join(', ')}`,
    );
  }

  if (rule.network && !input.allowNetwork) {
    throw new SafetyError(
      `Command "${binary}" may reach the network. Set ALLOW_NETWORK_TOOLS=1 to permit it.`,
    );
  }

  const forbidden = rule.forbiddenArgs ?? [];
  for (const arg of input.args) {
    if (typeof arg !== 'string') throw new SafetyError('All command arguments must be strings');
    if (CONTROL_CHARS.some((ch) => arg.includes(ch))) {
      throw new SafetyError(`Argument ${JSON.stringify(arg)} contains control characters and was rejected`);
    }
    if (forbidden.includes(arg)) {
      throw new SafetyError(`Argument "${arg}" is forbidden for "${binary}"`);
    }
  }

  // Block `git commit` style writes beyond the allowlist of read-only subcommands.
  if (binary === 'git') {
    const sub = input.args[0];
    const readOnly = ['status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'ls-files'];
    if (!sub || !readOnly.includes(sub)) {
      throw new SafetyError(`git "${sub ?? ''}" is not permitted; allowed: ${readOnly.join(', ')}`);
    }
  }

  return { binary, args: input.args };
}

/** Which whitelisted commands the model is told about (network-gated hidden). */
export function allowedCommandSummary(allowNetwork: boolean): string {
  return Object.entries(COMMAND_WHITELIST)
    .filter(([, rule]) => allowNetwork || !rule.network)
    .map(([bin, rule]) => `${bin} (${rule.purpose})`)
    .join(', ');
}
