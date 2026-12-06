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
 * run_command tool.
 *
 * Executes a whitelisted binary with an argument array (never a shell string),
 * inside the workspace, with a hard timeout, an output cap, and its own process
 * group so a hung child cannot survive the run. Windows has no POSIX process
 * groups via `detached`, so we fall back to taskkill /T there.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { COMMAND_WHITELIST, allowedCommandSummary, validateCommand } from './safety.js';
import { asString, asNumber } from '../utils/json.js';
import type { Tool, ToolContext, ToolResult } from '../types.js';

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_CHARS = 16_000;
const IS_WINDOWS = process.platform === 'win32';
/** Grace period after killing a timed-out tree before we force-settle the run. */
const KILL_GRACE_MS = 5_000;

/** Executable extensions to try on Windows when a bare binary name is given. */
const WINDOWS_EXTENSIONS = ['.cmd', '.exe', '.bat', '.ps1'];

/**
 * Resolve a bare binary name to an executable path by searching PATH.
 * Returns the resolved path if found, otherwise null.
 * On Windows, also tries appending .cmd / .exe / .bat / .ps1 extensions.
 * Exported for testing.
 */
export function resolveBinary(binary: string): string | null {
  // If the binary already contains a path separator, check it directly.
  if (binary.includes('/') || binary.includes('\\')) {
    return existsSync(binary) ? binary : null;
  }

  const pathEnv = process.env['PATH'] || '';
  const pathDirs = pathEnv.split(IS_WINDOWS ? ';' : ':').filter(Boolean);

  // On Windows, try each extension; on POSIX, try the bare name.
  const candidates = IS_WINDOWS
    ? WINDOWS_EXTENSIONS.map((ext) => `${binary}${ext}`)
    : [binary];

  for (const dir of pathDirs) {
    for (const candidate of candidates) {
      const fullPath = IS_WINDOWS ? `${dir}\\${candidate}` : `${dir}/${candidate}`;
      if (existsSync(fullPath)) {
        return fullPath;
      }
    }
  }

  return null;
}

/** Build a short, safe representation of the active PATH for error messages. Exported for testing. */
export function summarizePath(): string {
  const pathEnv = process.env['PATH'] || '';
  const dirs = pathEnv.split(IS_WINDOWS ? ';' : ':').filter(Boolean);
  return dirs.length > 0 ? `${dirs.length} dir(s), first: ${dirs[0]}` : '(empty PATH)';
}

/**
 * Quote one token for a cmd.exe command line (`/d /s /c ...`). Tokens that
 * contain whitespace or cmd metacharacters are wrapped in double quotes, and
 * embedded double quotes are doubled (the cmd.exe convention). This keeps a
 * path such as `C:\Program Files\nodejs\npm.cmd` from being split at the space
 * into `C:\Program` + `Files\nodejs\npm.cmd`. Exported for testing.
 */
export function quoteCmdToken(token: string): string {
  if (token.length > 0 && !/[\s"&|<>^()]/.test(token)) return token;
  return `"${token.replace(/"/g, '""')}"`;
}

/**
 * Build the command string for `cmd.exe /d /s /c` that launches a Windows
 * .cmd/.bat executable. The inner line quotes the executable and any args that
 * need it; the whole line is then wrapped in one more pair of quotes. With the
 * `/s` switch cmd.exe strips that outer pair, leaving a correctly quoted
 * command. Example:
 *   buildWindowsScriptCommand('C:\\Program Files\\nodejs\\npm.cmd', ['--version'])
 *     => ""C:\\Program Files\\nodejs\\npm.cmd" --version"
 * Exported for testing.
 */
export function buildWindowsScriptCommand(binary: string, args: string[]): string {
  const inner = [binary, ...args].map(quoteCmdToken).join(' ');
  return `"${inner}"`;
}

/** Node flags that syntax-check a FILE: `node -c file` / `node --check file`. */
const NODE_CHECK_FLAGS = ['-c', '--check'];

/** Coarse outcome of a command, used by the CLI to close the APPLYING ACTION box. */
export type CommandOutcome = 'ok' | 'timeout' | 'failed';

/**
 * Classify a command/tool result so the CLI can always show a clear closing
 * status (APPLIED / APPLY TIMEOUT / APPLY FAILED) instead of hanging silently.
 * Exported for testing.
 */
export function classifyCommandResult(result: Pick<ToolResult, 'ok' | 'content'>): CommandOutcome {
  if (result.ok) return 'ok';
  return /\bTIMEOUT\b|\[timeout\]/i.test(result.content) ? 'timeout' : 'failed';
}

/**
 * Split a small command line into tokens, honouring single/double quotes. Used
 * only to decode a command the model accidentally passed as one string (e.g.
 * `"git status --short"`); this is deliberately not a general shell parser.
 */
function tokenizeCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Correct the common model mistake of wrapping a shell command in node's
 * syntax-check flag, e.g. `node -c "git status"`. Node's `-c` / `--check`
 * treats the next token as a FILE, so it fails with
 * "Cannot find module .../git status". When that token is actually a
 * whitelisted command invocation, re-route to the real executable
 * (`git` + `status`). Real file checks (`node -c src/app.js`) and anything
 * unrecognised are returned unchanged. Exported for testing.
 */
export function normalizeCommandIntent(
  binary: string,
  args: string[],
): { binary: string; args: string[] } {
  if (binary !== 'node' || args.length === 0) return { binary, args };

  const first = args[0]!;
  let candidate: string | null = null;

  if (NODE_CHECK_FLAGS.includes(first) && args.length >= 2) {
    candidate = args.slice(1).join(' ');
  } else if (first.startsWith('--check=')) {
    candidate = [first.slice('--check='.length), ...args.slice(1)].join(' ');
  } else if (args.length === 1 && !first.startsWith('-') && /\s/.test(first)) {
    // `node "git status"` — a spaced bare token is a command, not a file path.
    candidate = first;
  }

  if (!candidate) return { binary, args };

  const tokens = tokenizeCommandLine(candidate);
  if (tokens.length < 2) return { binary, args };

  const target = tokens[0]!.toLowerCase();
  // Only re-route to a whitelisted, non-node executable. Never loop back to node.
  if (target === 'node' || !(target in COMMAND_WHITELIST)) return { binary, args };

  return { binary: target, args: tokens.slice(1) };
}

/** Whitelist env vars; never leak provider API keys into agent-spawned commands. */
function buildSafeEnv(): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    HOME: process.env['HOME'],
    USERPROFILE: process.env['USERPROFILE'],
    TMPDIR: process.env['TMPDIR'],
    TEMP: process.env['TEMP'],
    TMP: process.env['TMP'],
    NODE_ENV: 'development',
    NO_COLOR: '1',
    CI: '1',
    FORCE_COLOR: '0',
  };
  return Object.fromEntries(Object.entries(safe).filter(([, v]) => v !== undefined));
}

export function createRunCommandTool(allowNetwork: boolean): Tool {
  return {
    definition: {
      name: 'run_command',
      description:
        'Run a whitelisted command inside the workspace and return its exit code, stdout, and stderr. ' +
        `No shell is used: pass the binary and an args array. Allowed: ${allowedCommandSummary(allowNetwork)}.`,
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Bare binary name from the whitelist' },
          args: {
            type: 'array',
            items: { type: 'string' },
            description: 'Arguments, passed verbatim (no shell expansion)',
          },
          timeout_ms: { type: 'integer', description: `Timeout in ms, default ${DEFAULT_TIMEOUT_MS}` },
        },
        required: ['command'],
        additionalProperties: false,
      },
    },

    async execute(args, ctx: ToolContext): Promise<ToolResult> {
      const rawCommand = asString(args['command']);
      const rawArgs = Array.isArray(args['args']) ? args['args'] : [];
      const argv = rawArgs.map((a) => (typeof a === 'string' ? a : String(a)));

      let validated: { binary: string; args: string[] };
      try {
        validated = validateCommand({ command: rawCommand, args: argv, allowNetwork });
        // Guard against a model wrapping a command in node's syntax-check flag
        // (e.g. `node -c "git status"`). Re-route to the real executable and
        // re-validate so that binary's policy (e.g. git guards) still applies.
        const intent = normalizeCommandIntent(validated.binary, validated.args);
        if (intent.binary !== validated.binary) {
          validated = validateCommand({ command: intent.binary, args: intent.args, allowNetwork });
        }
      } catch (error) {
        return {
          toolCallId: 'run_command',
          name: 'run_command',
          ok: false,
          content: `Command rejected: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      // Resolve the binary path before spawning so we can surface a clear ENOENT
      // error instead of letting Node throw an opaque spawn error.
      const resolved = resolveBinary(validated.binary);
      if (!resolved) {
        return {
          toolCallId: 'run_command',
          name: validated.binary,
          ok: false,
          content: `Command not found: "${validated.binary}" is not executable on PATH (${summarizePath()}). ` +
            `Try \`which ${validated.binary}\` (or \`where ${validated.binary}\` on Windows) to locate it, ` +
            `or use an alternative available tool/package manager.`,
        };
      }

      const timeoutMs = Math.min(
        Math.max(asNumber(args['timeout_ms'], DEFAULT_TIMEOUT_MS), 1_000),
        10 * 60_000,
      );

      ctx.log(`$ ${resolved} ${validated.args.join(' ')}`);
      return run(resolved, validated.args, timeoutMs, ctx);
    },
  };
}

function run(
  binary: string,
  args: string[],
  timeoutMs: number,
  ctx: ToolContext,
): Promise<ToolResult> {
  return new Promise<ToolResult>((resolvePromise) => {
    const startedAt = performance.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    // Run with shell: false and clean, separate string args. Using shell: true
    // together with argument arrays causes DEP0190 and splits paths containing
    // spaces (e.g. "C:\Program Files\nodejs\npm.cmd" -> "C:\Program").
    const validArgs = args.filter((a): a is string => typeof a === 'string');

    // Windows .cmd / .bat executables must be launched through the command
    // interpreter (ComSpec || cmd.exe) — spawning them directly with
    // shell: false fails with EINVAL. We build a properly quoted command line
    // (the executable path is wrapped so spaced paths survive) instead of using
    // shell: true, which would trip DEP0190 with an args array.
    const isWindowsScript =
      IS_WINDOWS && (binary.toLowerCase().endsWith('.cmd') || binary.toLowerCase().endsWith('.bat'));
    const spawnBin = isWindowsScript ? (process.env['ComSpec'] || 'cmd.exe') : binary;
    const spawnArgs: string[] = isWindowsScript
      ? ['/d', '/s', '/c', buildWindowsScriptCommand(binary, validArgs)]
      : validArgs;

    // Validate spawn options: args must be clean strings, cwd must exist.
    const cwdValid = Boolean(ctx.workspaceDir) && existsSync(ctx.workspaceDir);
    if (!cwdValid) {
      resolvePromise({
        toolCallId: 'run_command',
        name: binary,
        ok: false,
        content: `Command failed to start: "${binary}" — invalid or missing cwd (${ctx.workspaceDir ?? 'undefined'}).`,
      });
      return;
    }

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(spawnBin, spawnArgs, {
        cwd: ctx.workspaceDir,
        shell: false,
        env: buildSafeEnv(),
        windowsHide: true,
        // Never give the child an interactive stdin: commands like `npm install`
        // can otherwise block forever waiting for a prompt with no TTY, and the
        // CLI appears to hang. 'ignore' wires stdin to NUL/empty instead.
        stdio: ['ignore', 'pipe', 'pipe'],
        // We already quoted the .cmd/.bat command line ourselves, so stop Node
        // from re-quoting the args — otherwise the two sets of quotes collide
        // and spaced paths break ("The network path was not found."). Only
        // relevant on Windows and only for the cmd.exe script path.
        ...(isWindowsScript ? { windowsVerbatimArguments: true } : {}),
      });
    } catch (error) {
      // spawn() can throw synchronously in some edge cases; treat it like a
      // spawn failure (ENOENT/EINVAL) and surface a clear message.
      const errCode = (error as NodeJS.ErrnoException).code;
      resolvePromise({
        toolCallId: 'run_command',
        name: binary,
        ok: false,
        content: `Command failed to start: "${binary}" — ${error instanceof Error ? error.message : String(error)} ` +
          `(cwd: ${ctx.workspaceDir}, args: ${JSON.stringify(validArgs)}, PATH: ${summarizePath()})` +
          `${errCode === 'EINVAL' ? ' EINVAL: invalid arguments for spawn on Windows.' : ''}`,
      });
      return;
    }

    let killTimer: NodeJS.Timeout | undefined;

    // Called on timeout/abort: mark timed out, kill the process tree, and arm a
    // hard fallback so a wedged child (or a kill that never reports 'close')
    // cannot hang the agent loop or the CLI forever.
    const terminate = (): void => {
      timedOut = true;
      killTree(child.pid);
      if (!killTimer) {
        killTimer = setTimeout(() => {
          if (!settled) {
            stderr += `\n[timeout] process did not exit within ${KILL_GRACE_MS}ms after being killed; abandoning it.`;
            finish(null, 'SIGKILL');
          }
        }, KILL_GRACE_MS);
      }
    };

    const timer = setTimeout(terminate, timeoutMs);

    const onAbort = (): void => terminate();
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      ctx.signal.removeEventListener('abort', onAbort);

      const durationMs = Math.round(performance.now() - startedAt);
      const ok = !timedOut && code === 0;

      if (timedOut) {
        stderr += `\n[timeout] command exceeded ${timeoutMs}ms and was terminated.`;
      }

      const parts: string[] = [
        `exit=${code ?? 'null'}${signal ? ` signal=${signal}` : ''} duration=${durationMs}ms${timedOut ? ` TIMEOUT(${timeoutMs}ms)` : ''}`,
      ];
      if (stdout.trim()) parts.push(`--- stdout ---\n${truncate(stdout)}`);
      if (stderr.trim()) parts.push(`--- stderr ---\n${truncate(stderr)}`);
      if (!stdout.trim() && !stderr.trim()) parts.push('(no output)');

      resolvePromise({
        toolCallId: 'run_command',
        name: binary,
        ok,
        content: parts.join('\n'),
      });
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += chunk.toString('utf8');
      ctx.onOutput?.('stdout', chunk.toString('utf8'));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS * 2) stderr += chunk.toString('utf8');
      ctx.onOutput?.('stderr', chunk.toString('utf8'));
    });

    child.on('error', (error) => {
      const errCode = (error as NodeJS.ErrnoException).code;
      const isEnOent = errCode === 'ENOENT';
      const isEinval = errCode === 'EINVAL';
      stderr += `\nspawn error: ${error.message}`;
      if (isEnOent) {
        stderr += `\nHint: binary "${binary}" not found on PATH (${summarizePath()}). ` +
          `Try \`which ${binary}\` (or \`where ${binary}\` on Windows) to locate it.`;
      }
      if (isEinval) {
        stderr += `\nEINVAL: spawn rejected "${spawnBin}" (cwd: ${ctx.workspaceDir}) ` +
          `args=${JSON.stringify(spawnArgs)}. On Windows, .cmd/.bat files must run via ` +
          `cmd.exe /d /s /c with the executable path quoted; verify args are all non-empty strings.`;
      }
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    if (IS_WINDOWS) {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { shell: false, windowsHide: true });
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text.trimEnd();
  const head = text.slice(0, MAX_OUTPUT_CHARS * 0.6);
  const tail = text.slice(-MAX_OUTPUT_CHARS * 0.4);
  return `${head.trimEnd()}\n… [${text.length - MAX_OUTPUT_CHARS} chars omitted] …\n${tail.trimStart()}`;
}
