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
    purpose: 'version control: status, diff, add, commit, checkout (branches only), remote (read-only), push (feature branches only)',
    forbiddenArgs: ['--force', '-f', '--hard'],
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
  // Sanitize the binary name: take only the leading alphanumeric token so that
  // any stray JSON/array remnants leaking from a malformed tool-call payload
  // (e.g. "git],command:") are stripped, leaving just "git".
  const binaryMatch = input.command.match(/^[a-zA-Z0-9_]+/);
  const binary = binaryMatch ? binaryMatch[0].toLowerCase() : '';

  if (input.command.includes('/') || input.command.includes('\\')) {
    throw new SafetyError(`Command "${input.command}" must be a bare binary name from the whitelist`);
  }
  if (binary.length === 0) throw new SafetyError('Empty command was rejected');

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

  // Normalize arguments: trim whitespace and reject empty or malformed args.
  // This prevents tool-call payload leakage (e.g. stray JSON/array syntax such
  // as "],command:" from bleeding into command names or arguments).
  const normalizedArgs: string[] = [];
  for (const arg of input.args) {
    if (typeof arg !== 'string') throw new SafetyError('All command arguments must be strings');
    const trimmed = arg.trim();
    if (trimmed.length === 0) throw new SafetyError('Empty command argument was rejected');
    // Reject args that look like JSON/array remnants leaking from tool call payload.
    if (/^[\[,\]\{\}:]/.test(trimmed) || /[,}\]\[]$/.test(trimmed)) {
      throw new SafetyError(`Argument "${trimmed}" looks like malformed JSON/array remnant and was rejected`);
    }
    normalizedArgs.push(trimmed);
  }

  const forbidden = rule.forbiddenArgs ?? [];
  for (const arg of normalizedArgs) {
    if (CONTROL_CHARS.some((ch) => arg.includes(ch))) {
      throw new SafetyError(`Argument ${JSON.stringify(arg)} contains control characters and was rejected`);
    }
    if (forbidden.includes(arg)) {
      throw new SafetyError(`Argument "${arg}" is forbidden for "${binary}"`);
    }
  }

  // Git-specific policy: allow status/diff/log/branch plus controlled write
  // operations (add, commit, push) on feature branches only.
  if (binary === 'git') {
    const sub = normalizedArgs[0];

    const allowedSubcommands = [
      'status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'ls-files',
      'add', 'commit', 'checkout', 'remote', 'push',
    ];

    const destructiveSubcommands = [
      'reset', 'clean', 'rebase', 'filter-branch', 'gc', 'rm', 'mv',
    ];

    // Block destructive subcommands entirely.
    if (sub && destructiveSubcommands.includes(sub)) {
      throw new SafetyError(`git "${sub}" is not permitted; destructive git operations are blocked`);
    }

    if (!sub || !allowedSubcommands.includes(sub)) {
      throw new SafetyError(
        `git "${sub ?? ''}" is not permitted; allowed: ${allowedSubcommands.join(', ')}`,
      );
    }

    // Block destructive flags anywhere in args (belt and suspenders on top of
    // rule.forbiddenArgs).
    const destructiveFlags = ['--force', '-f', '--hard'];
    for (const arg of normalizedArgs) {
      if (destructiveFlags.includes(arg)) {
        throw new SafetyError(`git flag "${arg}" is not permitted; destructive git flags are blocked`);
      }
    }

    // Remote: allow read-only inspection only (-v, get-url <name>), block
    // mutations (add, set-url, remove, rename, prune).
    if (sub === 'remote') {
      const remoteSub = normalizedArgs[1];
      const readOnlyRemoteOps = ['-v', 'get-url', 'show'];
      const mutatingRemoteOps = ['add', 'set-url', 'remove', 'rename', 'prune', 'set-head'];

      if (!remoteSub) {
        throw new SafetyError('git remote requires a subcommand (e.g. -v or get-url <name>)');
      }

      if (mutatingRemoteOps.includes(remoteSub)) {
        throw new SafetyError(`git remote "${remoteSub}" is not permitted; remote mutations are blocked`);
      }

      if (!readOnlyRemoteOps.includes(remoteSub)) {
        throw new SafetyError(
          `git remote "${remoteSub}" is not permitted; only read-only remote operations are allowed: ${readOnlyRemoteOps.join(', ')}`,
        );
      }

      // get-url <name> requires a remote name argument.
      if (remoteSub === 'get-url' && (!normalizedArgs[2] || normalizedArgs[2].length === 0)) {
        throw new SafetyError('git remote get-url requires a remote name argument');
      }
    }

    // Push: never allow pushing directly to main / master. Push to a feature
    // branch instead (git push -u origin <feature-branch>).
    if (sub === 'push') {
      const originIndex = normalizedArgs.indexOf('origin');
      if (originIndex !== -1 && originIndex + 1 < normalizedArgs.length) {
        const targetBranch = normalizedArgs[originIndex + 1]!;
        if (targetBranch === 'main' || targetBranch === 'master') {
          throw new SafetyError(
            `git push to "${targetBranch}" is not permitted; push to a feature branch instead`,
          );
        }
      }
    }

    // Commit: require -m / --message and enforce Conventional Commits format.
    if (sub === 'commit') {
      const messageFlagIndex = normalizedArgs.findIndex((a) => a === '-m' || a === '--message');
      if (messageFlagIndex === -1 || messageFlagIndex + 1 >= normalizedArgs.length) {
        throw new SafetyError('git commit requires a message via -m or --message');
      }
      const message = normalizedArgs[messageFlagIndex + 1]!;
      const conventionalRe =
        /^(feat|fix|refactor|chore|docs|test|style|perf|ci|build|revert)(\([a-z0-9-]+\))?: .+/;
      if (!conventionalRe.test(message)) {
        throw new SafetyError(
          'git commit message must follow Conventional Commits format: ' +
            '<type>(<scope>): <description>. Example: feat(auth): add login endpoint',
        );
      }
    }

    // Checkout: only allow creating/switching branches (git checkout -b <branch> or
    // git checkout <branch>). Block file restoration, cwd checkout, and detached
    // HEAD/checkout to commit hash or tag.
    if (sub === 'checkout') {
      const hasBFlag = normalizedArgs.includes('-b');

      // Find the first non-flag argument after the subcommand (the target:
      // branch name or pathspec). Skip args[0] which is the subcommand itself.
      const targetIndex = normalizedArgs.slice(1).findIndex((a) => !a.startsWith('-'));
      const target = targetIndex !== -1 ? normalizedArgs[targetIndex + 1] : undefined;

      // `git checkout -- <file>` or `git checkout .` restores files — blocked.
      const hasDashDash = normalizedArgs.includes('--');
      if (hasDashDash || target === '.') {
        throw new SafetyError(
          'git checkout with pathspec (e.g. "-- <file>" or ".") is not permitted; ' +
            'checkout branches only',
        );
      }

      // Require a branch target.
      if (!target) {
        throw new SafetyError('git checkout requires a branch name');
      }

      // Block checkout to a commit hash (40 hex chars) or short hash (7+ hex).
      const hashRe = /^[0-9a-f]{7,40}$/i;
      if (hashRe.test(target)) {
        throw new SafetyError(
          `git checkout to commit hash "${target}" is not permitted; checkout branches only`,
        );
      }

      // Branch name must be safe: lowercase, digits, hyphens, slashes only.
      const branchName = hasBFlag ? target : target;
      const safeBranchRe = /^(feat|fix|refactor|chore|docs|test|style|perf|ci|build|revert|agent)\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\/[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
      const simpleBranchRe = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\/[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
      if (!safeBranchRe.test(branchName) && !simpleBranchRe.test(branchName)) {
        throw new SafetyError(
          'branch name must be lowercase with digits, hyphens, or slashes only ' +
            '(e.g. feat/login, fix/navbar, agent/readme). No spaces or special characters.',
        );
      }

      // When not using -b, the target must be an existing branch. We cannot
      // verify that here without a git call, so the executor will surface the
      // error naturally if the branch does not exist.
    }
  }

  return { binary, args: normalizedArgs };
}

/** Which whitelisted commands the model is told about (network-gated hidden). */
export function allowedCommandSummary(allowNetwork: boolean): string {
  return Object.entries(COMMAND_WHITELIST)
    .filter(([, rule]) => allowNetwork || !rule.network)
    .map(([bin, rule]) => `${bin} (${rule.purpose})`)
    .join(', ');
}
