/**
 * run_command tool.
 *
 * Executes a whitelisted binary with an argument array (never a shell string),
 * inside the workspace, with a hard timeout, an output cap, and its own process
 * group so a hung child cannot survive the run. Windows has no POSIX process
 * groups via `detached`, so we fall back to taskkill /T there.
 */

import { spawn } from 'node:child_process';
import { allowedCommandSummary, validateCommand } from './safety.js';
import { asString, asNumber } from '../utils/json.js';
import type { Tool, ToolContext, ToolResult } from '../types.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_CHARS = 16_000;
const IS_WINDOWS = process.platform === 'win32';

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
      } catch (error) {
        return {
          toolCallId: 'run_command',
          name: 'run_command',
          ok: false,
          content: `Command rejected: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      const timeoutMs = Math.min(
        Math.max(asNumber(args['timeout_ms'], DEFAULT_TIMEOUT_MS), 1_000),
        10 * 60_000,
      );

      ctx.log(`$ ${validated.binary} ${validated.args.join(' ')}`);
      return run(validated.binary, validated.args, timeoutMs, ctx);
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

    const child = spawn(binary, args, {
      cwd: ctx.workspaceDir,
      shell: false,
      env: buildSafeEnv(),
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);

    const onAbort = (): void => {
      timedOut = true;
      killTree(child.pid);
    };
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);

      const durationMs = Math.round(performance.now() - startedAt);
      const ok = !timedOut && code === 0;

      const parts: string[] = [
        `exit=${code ?? 'null'}${signal ? ` signal=${signal}` : ''} duration=${durationMs}ms${timedOut ? ' TIMEOUT' : ''}`,
      ];
      if (stdout.trim()) parts.push(`--- stdout ---\n${truncate(stdout)}`);
      if (stderr.trim()) parts.push(`--- stderr ---\n${truncate(stderr)}`);
      if (!stdout.trim() && !stderr.trim()) parts.push('(no output)');

      resolvePromise({
        toolCallId: 'run_command',
        name: 'run_command',
        ok,
        content: parts.join('\n'),
      });
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS * 2) stderr += chunk.toString('utf8');
    });

    child.on('error', (error) => {
      stderr += `\nspawn error: ${error.message}`;
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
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
