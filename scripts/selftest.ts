/**
 * Dependency-free self-test. Verifies the parts that must work without an LLM:
 * workspace confinement, command whitelist, file tools, retry/backoff, the agent
 * tool-calling loop (via a stub provider), and orchestrator plan parsing.
 *
 *   pnpm exec tsx scripts/selftest.ts
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Logger } from '../src/utils/logger.js';
import { LLMError } from '../src/utils/errors.js';
import { validateCommand, resolveInsideWorkspace, SafetyError } from '../src/tools/safety.js';
import { createToolRegistry } from '../src/tools/index.js';
import { executeTool } from '../src/tools/index.js';
import { resolveBinary, summarizePath, quoteCmdToken, buildWindowsScriptCommand, normalizeCommandIntent, classifyCommandResult } from '../src/tools/command.tool.js';
import { Agent } from '../src/core/agent.js';
import { Orchestrator, parseCeoPlan, extractSection } from '../src/core/orchestrator.js';
import { classifyIntent } from '../src/core/intent.js';
import { renderRunSummary, renderTaskReceipt } from '../src/cli/report.js';
import { setAgentSkillMode } from '../src/cli/skills.command.js';
import { loadCompanyConfig } from '../src/config/company.config.js';
import { withRetry } from '../src/utils/retry.js';
import {
  buildSkillRegistry,
  discoverSkills,
  loadSkillFromPath,
  parseSkillDocument,
} from '../src/skills/index.js';
import { completeSlash, nearestSlashCommand, tokenizeCommandLine } from '../src/cli/slash.js';
import { renderCodeBlock, renderDiff, summarizeAction } from '../src/cli/code.js';
import type { CompanyConfig, FileChange, RoleConfig, ToolContext } from '../src/types.js';

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1;
    process.stdout.write(`  ok   ${name}\n`);
  } else {
    failed += 1;
    process.stdout.write(`  FAIL ${name}${detail ? ` — ${detail}` : ''}\n`);
  }
}

async function expectThrow(name: string, fn: () => unknown | Promise<unknown>, matcher?: RegExp): Promise<void> {
  try {
    await fn();
    check(name, false, 'expected a throw');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    check(name, matcher ? matcher.test(message) : true, message);
  }
}

function makeCtx(workspaceDir: string): ToolContext {
  return {
    workspaceDir,
    signal: new AbortController().signal,
    log: () => {},
  };
}

async function main(): Promise<void> {
  const logger = new Logger('selftest', 'error');
  const workspace = await mkdtemp(join(tmpdir(), 'aac-'));
  const config = loadCompanyConfig();

  process.stdout.write('\nSAFETY: workspace confinement\n');
  check('accepts a normal relative path', resolveInsideWorkspace(workspace, 'src/a.ts').startsWith(workspace));
  await expectThrow('rejects ../../etc/passwd', () => resolveInsideWorkspace(workspace, '../../etc/passwd'), /outside the workspace/);
  await expectThrow('rejects a deep traversal', () => resolveInsideWorkspace(workspace, 'a/../../../x'), /outside the workspace/);
  await expectThrow('rejects an absolute path outside', () => resolveInsideWorkspace(workspace, process.platform === 'win32' ? 'C:/Windows/System32' : '/etc/passwd'), /outside the workspace/);

  process.stdout.write('\nSAFETY: command policy\n');
  check('allows node --version', validateCommand({ command: 'node', args: ['--version'], allowNetwork: false }).binary === 'node');
  await expectThrow('rejects unlisted binary', () => validateCommand({ command: 'curl', args: [], allowNetwork: true }), /not whitelisted/);
  await expectThrow('rejects control characters', () => validateCommand({ command: 'echo', args: ['hi\nrm -rf /'], allowNetwork: false }), /control characters/);
  check('shell chars are inert, not rejected (no shell is used)', validateCommand({ command: 'echo', args: ['a; b | c'], allowNetwork: false }).args[0] === 'a; b | c');
  await expectThrow('rejects a path as binary', () => validateCommand({ command: './evil.sh', args: [], allowNetwork: false }), /bare binary name/);
  check('allows git push (no target = current branch)', validateCommand({ command: 'git', args: ['push'], allowNetwork: false }).args[0] === 'push');
  await expectThrow('rejects git push origin main', () => validateCommand({ command: 'git', args: ['push', 'origin', 'main'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git push origin master', () => validateCommand({ command: 'git', args: ['push', 'origin', 'master'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git reset --hard', () => validateCommand({ command: 'git', args: ['reset', '--hard'], allowNetwork: false }), /forbidden|not permitted/);
  await expectThrow('rejects git --force flag', () => validateCommand({ command: 'git', args: ['push', '--force'], allowNetwork: false }), /forbidden|not permitted/);
  await expectThrow('rejects git commit without message', () => validateCommand({ command: 'git', args: ['commit'], allowNetwork: false }), /requires a message/);
  await expectThrow('rejects non-conventional commit message', () => validateCommand({ command: 'git', args: ['commit', '-m', 'fix stuff'], allowNetwork: false }), /Conventional Commits/);
  check('allows conventional commit message', validateCommand({ command: 'git', args: ['commit', '-m', 'feat(auth): add login endpoint'], allowNetwork: false }).args[0] === 'commit');
  check('allows git add', validateCommand({ command: 'git', args: ['add', 'src/foo.ts'], allowNetwork: false }).args[0] === 'add');
  check('allows git status', validateCommand({ command: 'git', args: ['status'], allowNetwork: false }).args[0] === 'status');
  check('allows git checkout -b feature branch', validateCommand({ command: 'git', args: ['checkout', '-b', 'feat/login'], allowNetwork: false }).args[0] === 'checkout');
  check('allows git checkout existing branch', validateCommand({ command: 'git', args: ['checkout', 'feat/login'], allowNetwork: false }).args[0] === 'checkout');
  await expectThrow('rejects git checkout pathspec file', () => validateCommand({ command: 'git', args: ['checkout', '--', 'src/foo.ts'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git checkout dot', () => validateCommand({ command: 'git', args: ['checkout', '.'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git checkout commit hash', () => validateCommand({ command: 'git', args: ['checkout', 'abc1234'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git checkout branch with space', () => validateCommand({ command: 'git', args: ['checkout', '-b', 'my branch'], allowNetwork: false }), /branch name/);
  await expectThrow('rejects git checkout branch with special char', () => validateCommand({ command: 'git', args: ['checkout', '-b', 'feat/login!'], allowNetwork: false }), /branch name/);
  check('allows git remote -v', validateCommand({ command: 'git', args: ['remote', '-v'], allowNetwork: false }).args[1] === '-v');
  check('allows git remote get-url origin', validateCommand({ command: 'git', args: ['remote', 'get-url', 'origin'], allowNetwork: false }).args[1] === 'get-url');
  await expectThrow('rejects git remote add', () => validateCommand({ command: 'git', args: ['remote', 'add', 'origin', 'https://example.com/repo.git'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git remote set-url', () => validateCommand({ command: 'git', args: ['remote', 'set-url', 'origin', 'https://example.com/repo.git'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git remote remove', () => validateCommand({ command: 'git', args: ['remote', 'remove', 'origin'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git remote rename', () => validateCommand({ command: 'git', args: ['remote', 'rename', 'origin', 'upstream'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git remote prune', () => validateCommand({ command: 'git', args: ['remote', 'prune', 'origin'], allowNetwork: false }), /not permitted/);
  await expectThrow('rejects git remote without subcommand', () => validateCommand({ command: 'git', args: ['remote'], allowNetwork: false }), /requires a subcommand/);
  await expectThrow('rejects arg with JSON array remnant', () => validateCommand({ command: 'git', args: ['status', '],command:'], allowNetwork: false }), /JSON\/array remnant/);
  await expectThrow('rejects arg starting with bracket', () => validateCommand({ command: 'git', args: ['[status'], allowNetwork: false }), /JSON\/array remnant/);
  check('trims whitespace in args', validateCommand({ command: 'git', args: ['  status  '], allowNetwork: false }).args[0] === 'status');
  check('sanitizes command name with JSON remnant', validateCommand({ command: 'git],command:', args: ['status'], allowNetwork: false }).binary === 'git');
  await expectThrow('blocks pnpm when network tools are off', () => validateCommand({ command: 'pnpm', args: ['install'], allowNetwork: false }), /network/);
  check('permits pnpm when network tools are on', validateCommand({ command: 'pnpm', args: ['run', 'build'], allowNetwork: true }).binary === 'pnpm');

  process.stdout.write('\nTOOLS: file round trip\n');
  const registry = createToolRegistry(false);
  const taskCtx = makeCtx(workspace);

  const write = registry.get('write_file')!;
  const read = registry.get('read_file')!;
  const list = registry.get('list_dir')!;
  const run = registry.get('run_command')!;

  const w1 = await executeTool(write, 'c1', { path: 'src/hello.ts', content: 'export const x = 1;\nexport const y = 2;\n' }, taskCtx);
  check('write_file creates nested path', w1.ok, w1.content);
  check('file actually exists on disk', (await readFile(join(workspace, 'src/hello.ts'), 'utf8')).includes('export const y = 2'));

  const r1 = await executeTool(read, 'c2', { path: 'src/hello.ts' }, taskCtx);
  check('read_file returns guttered content', r1.ok && r1.content.includes('1 | export const x = 1;'), r1.content.slice(0, 120));

  const r2 = await executeTool(read, 'c3', { path: 'src/hello.ts', start_line: 2, end_line: 2 }, taskCtx);
  check('read_file honours line range', r2.ok && r2.content.includes('2 | export const y = 2;') && !r2.content.includes('x = 1'), r2.content);

  const r3 = await executeTool(read, 'c4', { path: '../../secret.txt' }, taskCtx);
  check('read_file refuses traversal', !r3.ok && /outside the workspace/.test(r3.content), r3.content);

  const l1 = await executeTool(list, 'c5', { path: '.', recursive: true }, taskCtx);
  check('list_dir shows the written file', l1.ok && l1.content.includes('src/hello.ts'), l1.content);

  const cmdOk = await executeTool(run, 'c6', { command: 'node', args: ['-e', 'console.log("hi from node")'] }, taskCtx);
  check('run_command executes and captures stdout', cmdOk.ok && cmdOk.content.includes('hi from node'), cmdOk.content);

  const cmdFail = await executeTool(run, 'c7', { command: 'node', args: ['-e', 'process.exit(3)'] }, taskCtx);
  check('run_command reports non-zero exit', !cmdFail.ok && cmdFail.content.includes('exit=3'), cmdFail.content);

  const cmdReject = await executeTool(run, 'c8', { command: 'bash', args: ['-c', 'echo pwned'] }, taskCtx);
  check('run_command refuses non-whitelisted binary', !cmdReject.ok && /not whitelisted/.test(cmdReject.content), cmdReject.content);

  process.stdout.write('\nCOMMAND: ENOENT & resolution\n');
  const enoOk = await executeTool(run, 'eno-1', { command: 'node', args: ['--version'], timeout_ms: 5000 }, taskCtx);
  check('run_command resolves node on PATH', enoOk.ok && enoOk.content.includes('v'), enoOk.content.slice(0, 120));

  // resolveBinary should find node on PATH.
  const resolvedNode = resolveBinary('node');
  check('resolveBinary finds node on PATH', typeof resolvedNode === 'string' && resolvedNode.length > 0, String(resolvedNode));

  // resolveBinary should return null for a nonexistent binary.
  const resolvedMissing = resolveBinary('__nonexistent_cmd_xyz__');
  check('resolveBinary returns null for missing binary', resolvedMissing === null, String(resolvedMissing));

  // summarizePath should return a non-empty PATH description.
  const pathSummary = summarizePath();
  check('summarizePath returns PATH info', pathSummary.length > 0 && (pathSummary.includes('dir(s)') || pathSummary.includes('empty PATH')), pathSummary);

  // A nonexistent whitelisted-style command should produce a clear ENOENT error via executeTool.
  // Since all whitelisted binaries exist on this system, we test via validateCommand + resolveBinary
  // that a missing binary is detected: validateCommand passes for whitelisted name,
  // but resolveBinary returns null.
  // A nonexistent binary should produce a clear ENOENT-style error via executeTool,
  // without crashing the loop. Temporarily empty PATH to force resolveBinary to fail.
  const originalPath = process.env['PATH'];
  process.env['PATH'] = '';
  const eno = await executeTool(run, 'eno-2', { command: 'node', args: ['--version'], timeout_ms: 5000 }, taskCtx);
  process.env['PATH'] = originalPath;
  check('run_command returns ENOENT error for missing binary', !eno.ok && eno.content.includes('not found') && eno.content.includes('PATH'), eno.content.slice(0, 200));
  check('run_command ENOENT mentions command name', eno.content.includes('node'), eno.content.slice(0, 200));
  check('run_command ENOENT mentions PATH summary', eno.content.includes('empty PATH'), eno.content.slice(0, 200));
  check('run_command ENOENT suggests which/where', eno.content.includes('which') || eno.content.includes('where'), eno.content.slice(0, 200));

  const validated = validateCommand({ command: 'git', args: ['status'], allowNetwork: false });
  check('validateCommand accepts whitelisted git', validated.binary === 'git');
  const resolvedGit = resolveBinary(validated.binary);
  check('resolveBinary finds git on PATH', typeof resolvedGit === 'string' && resolvedGit.length > 0, String(resolvedGit));

  const cmdInj = await executeTool(run, 'c9', { command: 'echo', args: ['a && rm -rf /'] }, taskCtx);
  check('injection payload is echoed literally, not executed', cmdInj.ok && cmdInj.content.includes('a && rm -rf /'), cmdInj.content);
  const cmdCc = await executeTool(run, 'c10', { command: 'echo', args: ['line1\nline2'] }, taskCtx);
  check('run_command rejects control characters', !cmdCc.ok && /control characters/.test(cmdCc.content), cmdCc.content);

  const cmdSpaced = await executeTool(run, 'c11', { command: 'echo', args: ['hello world'] }, taskCtx);
  check('run_command handles args with spaces (no shell splitting)', cmdSpaced.ok && cmdSpaced.content.includes('hello world'), cmdSpaced.content);

  process.stdout.write('\nCOMMAND: Windows .cmd spaced-path quoting\n');
  // The builder must quote a spaced executable path so cmd.exe never splits
  // "C:\Program Files\nodejs\npm.cmd" into "C:\Program" + "Files\...".
  check('quoteCmdToken leaves simple tokens untouched', quoteCmdToken('--version') === '--version', quoteCmdToken('--version'));
  check(
    'quoteCmdToken quotes a spaced executable path',
    quoteCmdToken('C:\\Program Files\\nodejs\\npm.cmd') === '"C:\\Program Files\\nodejs\\npm.cmd"',
    quoteCmdToken('C:\\Program Files\\nodejs\\npm.cmd'),
  );
  check('quoteCmdToken quotes cmd metacharacters', quoteCmdToken('a&b') === '"a&b"', quoteCmdToken('a&b'));
  const builtNpm = buildWindowsScriptCommand('C:\\Program Files\\nodejs\\npm.cmd', ['--version']);
  check(
    'buildWindowsScriptCommand quotes spaced path + wraps the command',
    builtNpm === '""C:\\Program Files\\nodejs\\npm.cmd" --version"',
    builtNpm,
  );

  if (process.platform === 'win32') {
    const comspec = process.env['ComSpec'] || 'cmd.exe';
    const spacedDir = join(tmpdir(), 'atma spaced cmd test');
    await mkdir(spacedDir, { recursive: true });
    const spacedCmd = join(spacedDir, 'echoargs.cmd');
    await writeFile(spacedCmd, '@echo off\r\necho OK:%*\r\n', 'utf8');

    // Direct spawn of a .cmd with shell:false is exactly what raises EINVAL;
    // the executor now routes .cmd/.bat through ComSpec to avoid it.
    const directEinval = await new Promise<string>((resolve) => {
      let direct: ReturnType<typeof spawn>;
      try {
        direct = spawn(spacedCmd, ['--version'], { shell: false, windowsHide: true });
      } catch (err) {
        resolve((err as NodeJS.ErrnoException).code ?? (err as Error).message);
        return;
      }
      direct.on('error', (err) => resolve((err as NodeJS.ErrnoException).code ?? err.message));
      direct.on('close', () => resolve('no-error'));
    });
    check('direct .cmd spawn with shell:false raises EINVAL', directEinval === 'EINVAL', directEinval);

    // The executor's path (ComSpec + quoted command + verbatim args) runs a
    // spaced .cmd successfully, including args with spaces and metacharacters.
    const builtSpaced = buildWindowsScriptCommand(spacedCmd, ['--version', 'a&b', 'hello world']);
    const viaCmd = await new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      let out = '';
      let err = '';
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(comspec, ['/d', '/s', '/c', builtSpaced], {
          shell: false,
          windowsHide: true,
          windowsVerbatimArguments: true,
        });
      } catch (e) {
        resolve({ code: null, out, err: String(e) });
        return;
      }
      child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
      child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
      child.on('error', (e) => resolve({ code: null, out, err: String(e) }));
      child.on('close', (code) => resolve({ code, out, err }));
    });
    check(
      'spaced .cmd runs via ComSpec without "C:\\Program" split',
      viaCmd.code === 0 && viaCmd.out.includes('OK:--version') && !/(is not recognized|C:\\Program)/i.test(viaCmd.err + viaCmd.out),
      JSON.stringify(viaCmd),
    );
    check('spaced .cmd receives args with spaces and metacharacters intact', viaCmd.out.includes('hello world') && viaCmd.out.includes('a&b'), viaCmd.out);

    await rm(spacedDir, { recursive: true, force: true });
  }

  process.stdout.write('\nCOMMAND: node -c command wrapping (git status)\n');
  // A shell command must never be passed to node as a file/module path.
  const remapGit = normalizeCommandIntent('node', ['-c', 'git status']);
  check('normalizeCommandIntent reroutes node -c "git status" to git', remapGit.binary === 'git' && remapGit.args.join(' ') === 'status', JSON.stringify(remapGit));
  const remapShort = normalizeCommandIntent('node', ['--check', 'git status --short']);
  check('normalizeCommandIntent reroutes node --check to git with args', remapShort.binary === 'git' && remapShort.args.join(' ') === 'status --short', JSON.stringify(remapShort));
  const remapBare = normalizeCommandIntent('node', ['git status']);
  check('normalizeCommandIntent reroutes bare node "git status"', remapBare.binary === 'git' && remapBare.args[0] === 'status', JSON.stringify(remapBare));
  const keepFile = normalizeCommandIntent('node', ['-c', 'src/app.js']);
  check('normalizeCommandIntent leaves a real file check alone', keepFile.binary === 'node' && keepFile.args[1] === 'src/app.js', JSON.stringify(keepFile));
  const keepGit = normalizeCommandIntent('git', ['status']);
  check('normalizeCommandIntent leaves git untouched', keepGit.binary === 'git' && keepGit.args[0] === 'status', JSON.stringify(keepGit));

  const nodeCGit = await executeTool(run, 'c12', { command: 'node', args: ['-c', 'git status'] }, taskCtx);
  check(
    'run_command never passes "git status" to node as a module path',
    !nodeCGit.content.includes('Cannot find module') && !nodeCGit.content.includes('node:internal'),
    nodeCGit.content.slice(0, 240),
  );
  check(
    'git status is executed as git, not node -c',
    /not a git repository|On branch|nothing to commit|fatal: not a git/i.test(nodeCGit.content),
    nodeCGit.content.slice(0, 240),
  );

  process.stdout.write('\nCOMMAND: slow command & timeout\n');
  const slowOk = await executeTool(
    run,
    'slow-1',
    { command: 'node', args: ['-e', 'setTimeout(() => console.log("slow-done"), 700)'], timeout_ms: 5000 },
    taskCtx,
  );
  check('slow command completes within its timeout', slowOk.ok && slowOk.content.includes('slow-done'), slowOk.content.slice(0, 200));

  const timeoutStarted = Date.now();
  const timedOut = await executeTool(
    run,
    'slow-2',
    { command: 'node', args: ['-e', 'setTimeout(() => {}, 5000)'], timeout_ms: 1000 },
    taskCtx,
  );
  const timeoutElapsed = Date.now() - timeoutStarted;
  check('timeout stops a long-running command', !timedOut.ok && /TIMEOUT/i.test(timedOut.content), timedOut.content.slice(0, 240));
  check('timeout reports the limit and termination', /exceeded 1000ms|terminated/i.test(timedOut.content), timedOut.content.slice(0, 240));
  check('timeout resolves promptly instead of hanging', timeoutElapsed < 4000, `${timeoutElapsed}ms`);
  check('classifyCommandResult marks timeout clearly', classifyCommandResult(timedOut) === 'timeout', classifyCommandResult(timedOut));
  check('classifyCommandResult marks success', classifyCommandResult(slowOk) === 'ok', classifyCommandResult(slowOk));
  check('classifyCommandResult marks ordinary failure', classifyCommandResult({ ok: false, content: 'exit=1 boom' }) === 'failed', classifyCommandResult({ ok: false, content: 'exit=1 boom' }));

  const stdinSafe = await executeTool(
    run,
    'slow-3',
    {
      command: 'node',
      args: [
        '--input-type=module',
        '-e',
        'import { readFileSync } from "node:fs"; const d = readFileSync(0, "utf8"); console.log("stdin-bytes=" + d.length);',
      ],
      timeout_ms: 5000,
    },
    taskCtx,
  );
  check('command stdin is non-interactive (no hang)', stdinSafe.ok && stdinSafe.content.includes('stdin-bytes=0'), stdinSafe.content.slice(0, 200));

  process.stdout.write('\nTOOLS: live file-change diffs\n');
  const changes: FileChange[] = [];
  const diffCtx: ToolContext = {
    ...makeCtx(workspace),
    onFileChange: (change) => changes.push(change),
  };
  await executeTool(
    write,
    'd1',
    { path: 'src/diff.ts', content: 'const a = 1;\nconst b = 2;\n' },
    diffCtx,
  );
  await executeTool(
    write,
    'd2',
    { path: 'src/diff.ts', content: 'const a = 1;\nconst b = 3;\nconst c = 4;\n' },
    diffCtx,
  );
  check(
    'new file reports before=null and the written content',
    changes[0]?.before === null && changes[0]?.after.includes('const b = 2'),
    JSON.stringify(changes[0]),
  );
  check(
    'overwrite reports the previous content',
    changes[1]?.before?.includes('const b = 2') === true &&
      changes[1]?.after.includes('const b = 3') === true,
    JSON.stringify(changes[1]),
  );

  const renderedDiff = renderDiff(
    {
      path: 'src/diff.ts',
      before: 'const a = 1;\nconst b = 2;\n',
      after: 'const a = 1;\nconst b = 3;\nconst c = 4;\n',
    },
    { role: 'assistant' },
  );
  check(
    'diff renderer marks additions and removals with counts',
    renderedDiff.includes('+2') &&
      renderedDiff.includes('-1') &&
      renderedDiff.includes('const b = 3') &&
      renderedDiff.includes('const b = 2'),
    renderedDiff,
  );
  check(
    'diff renderer keeps context and a hunk header',
    renderedDiff.includes('@@') && renderedDiff.includes('const a = 1;'),
    renderedDiff,
  );
  const renderedCode = renderCodeBlock(['const x = 1;', 'const y = 2;'], 'ts').join('\n');
  check(
    'fenced code renderer adds a language label and line numbers',
    renderedCode.includes('ts') && renderedCode.includes('1 const x = 1;'),
    renderedCode,
  );
  check(
    'pending action summary hides raw file content',
    summarizeAction('write_file', { path: 'src/app.ts', content: 'a\nb\n' }).includes('src/app.ts') &&
      !summarizeAction('write_file', { path: 'src/app.ts', content: 'a\nb\n' }).includes('a\nb'),
    summarizeAction('write_file', { path: 'src/app.ts', content: 'a\nb\n' }),
  );

  process.stdout.write('\nRETRY: exponential backoff\n');
  let attempts = 0;
  const started = Date.now();
  const retried = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new LLMError('429 too many requests', { kind: 'rate_limit', provider: 'test', retryable: true });
      }
      return 'ok';
    },
    { attempts: 5, baseDelayMs: 20, maxDelayMs: 100 },
  );
  check('succeeds after transient 429s', retried === 'ok' && attempts === 3, `attempts=${attempts}`);
  check('did actually wait between retries', Date.now() - started >= 30, `${Date.now() - started}ms`);

  attempts = 0;
  await expectThrow(
    'does not retry a non-retryable auth error',
    async () => {
      await withRetry(
        async () => {
          attempts += 1;
          throw new LLMError('401 unauthorized', { kind: 'auth', provider: 'test', retryable: false });
        },
        { attempts: 5, baseDelayMs: 5, maxDelayMs: 10 },
      );
    },
    /unauthorized/,
  );
  check('auth error stops immediately', attempts === 1, `attempts=${attempts}`);

  process.stdout.write('\nAGENT: tool-calling loop (stub provider)\n');
  // A stub factory that forces one tool call, then answers. Verifies the loop
  // wires tool results back to the model and the record is accurate.
  let round = 0;
  const stubFactory = {
    resolveChain: async (params: { request: { tools?: unknown[] }; runtime: unknown; chain: string[] }) => {
      round += 1;
      if (round === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'call-1', name: 'write_file', arguments: { path: 'out/stub.txt', content: 'written by stub\n' } }],
          finishReason: 'tool_calls',
          usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
          model: 'stub-model',
          provider: 'groq',
          latencyMs: 5,
        };
      }
      const sawToolResult = JSON.stringify(params.request.tools ?? []).length >= 0;
      return {
        text: '### IMPLEMENTATION LOG\nwrote out/stub.txt\n\nHANDOFF: qa_reviewer — check out/stub.txt',
        toolCalls: [],
        finishReason: 'stop',
        usage: { inputTokens: 150, outputTokens: 40, totalTokens: 190 },
        model: 'stub-model',
        provider: 'groq',
        latencyMs: 7,
        sawToolResult,
      };
    },
    describeChain: () => [],
  };

  const agent = new Agent(config.roles.senior_engineer, {
    company: config,
    factory: stubFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 4 },
    logger,
    tools: registry,
  });

  const record = await agent.invoke({ brief: 'Write out/stub.txt with a single line.' });
  check('loop executed one tool round', record.toolRounds === 1, `rounds=${record.toolRounds}`);
  check('tool trace recorded the write', record.tools.length === 1 && record.tools[0]?.name === 'write_file', JSON.stringify(record.tools));
  check('tool result is on disk', (await readFile(join(workspace, 'out/stub.txt'), 'utf8')).includes('written by stub'));
  check('token accounting sums both rounds', record.totalTokens === 310, `total=${record.totalTokens}`);
  check('final text came from round 2', record.output.includes('HANDOFF: qa_reviewer'));
  check('provider reported honestly', record.provider === 'groq' && record.model === 'stub-model');
  check('system prompt is composed from core + role', agent['systemPrompt'].includes('OPERATING CONTRACT') && agent['systemPrompt'].includes('# ROLE: Senior Engineer'), 'prompt missing sections');

  process.stdout.write('\nAGENT: command error -> temp log -> continue\n');
  // A failing command (non-zero exit) must be written to a temp log and fed
  // back to the model, which continues instead of the task dying silently.
  let failRound = 0;
  let sawErrorLogRef = false;
  const failFactory = {
    resolveChain: async (params: { request: { messages?: unknown[] } }) => {
      failRound += 1;
      if (failRound === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'f1', name: 'run_command', arguments: { command: 'node', args: ['-e', 'process.exit(2)'] } }],
          finishReason: 'tool_calls',
          usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 },
          model: 'stub-model',
          provider: 'groq',
          latencyMs: 3,
        };
      }
      sawErrorLogRef = JSON.stringify(params.request.messages ?? []).includes('[ERROR LOG SAVED TO:');
      return {
        text: 'Recovered: the command exited 2, I read the temp log and tried an alternative.',
        toolCalls: [],
        finishReason: 'stop',
        usage: { inputTokens: 60, outputTokens: 20, totalTokens: 80 },
        model: 'stub-model',
        provider: 'groq',
        latencyMs: 3,
      };
    },
    describeChain: () => [],
  };
  const failAgent = new Agent(config.roles.senior_engineer, {
    company: config,
    factory: failFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 4 },
    logger,
    tools: registry,
  });
  const failRecord = await failAgent.invoke({ brief: 'Run node and recover from any failure.' });
  check(
    'non-zero command exit is returned to the loop (not fatal)',
    failRecord.toolRounds === 1 && failRecord.tools[0]?.ok === false,
    JSON.stringify(failRecord.tools),
  );
  const failLogPath = failRecord.errorLogPath;
  const failLogText = failLogPath ? await readFile(failLogPath, 'utf8') : '';
  check('failed command produced a temp error log path', typeof failLogPath === 'string' && failLogPath.length > 0, String(failLogPath));
  check('temp error log exists on disk with exit detail', failLogText.includes('exit=2'), failLogText.slice(0, 120));
  check('agent loop saw the error log path and continued', sawErrorLogRef && failRecord.output.includes('Recovered'), failRecord.output);

  // A timed-out command must likewise be logged and returned to the loop.
  let timeoutRound = 0;
  const timeoutFactory = {
    resolveChain: async () => {
      timeoutRound += 1;
      if (timeoutRound === 1) {
        return {
          text: '',
          toolCalls: [
            {
              id: 't1',
              name: 'run_command',
              arguments: { command: 'node', args: ['-e', 'setTimeout(() => {}, 5000)'], timeout_ms: 1000 },
            },
          ],
          finishReason: 'tool_calls',
          usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
          model: 'stub-model',
          provider: 'groq',
          latencyMs: 2,
        };
      }
      return {
        text: 'Recovered from the timeout and tried an alternative.',
        toolCalls: [],
        finishReason: 'stop',
        usage: { inputTokens: 20, outputTokens: 8, totalTokens: 28 },
        model: 'stub-model',
        provider: 'groq',
        latencyMs: 2,
      };
    },
    describeChain: () => [],
  };
  const timeoutAgent = new Agent(config.roles.senior_engineer, {
    company: config,
    factory: timeoutFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 4 },
    logger,
    tools: registry,
  });
  const timeoutRecord = await timeoutAgent.invoke({ brief: 'Run a command that times out, then recover.' });
  const timeoutLogPath = timeoutRecord.errorLogPath;
  const timeoutLogText = timeoutLogPath ? await readFile(timeoutLogPath, 'utf8') : '';
  check('timed-out command is logged to a temp file', /TIMEOUT/i.test(timeoutLogText), timeoutLogText.slice(0, 160));
  check(
    'agent continues after a timeout',
    timeoutRecord.tools[0]?.ok === false && timeoutRecord.output.includes('Recovered'),
    timeoutRecord.output,
  );

  process.stdout.write('\nSKILLS: discovery, frontmatter, and registry\n');
  const skillRoot = join(workspace, '.atma', 'skills');
  const skillDir = join(skillRoot, 'pdf_report');
  await mkdir(skillDir, { recursive: true });
  const skillMarkdown = [
    '---',
    'name: PDF Report',
    'description: Build a polished PDF report.',
    '---',
    '# PDF Report',
    '',
    'Always start with a summary table before the details.',
    '',
  ].join('\n');
  await writeFile(join(skillDir, 'SKILL.md'), skillMarkdown, 'utf8');

  const parsedSkill = parseSkillDocument(skillMarkdown);
  check('frontmatter name is parsed', parsedSkill.name === 'PDF Report', parsedSkill.name);
  check(
    'frontmatter description is parsed',
    parsedSkill.description === 'Build a polished PDF report.',
    parsedSkill.description,
  );
  check(
    'body excludes frontmatter',
    parsedSkill.body.startsWith('# PDF Report') && !parsedSkill.body.includes('name: PDF'),
    parsedSkill.body.slice(0, 60),
  );

  const discovered = discoverSkills(skillRoot);
  const discoveredPdf = discovered.find((skill) => skill.id === 'pdf_report');
  check(
    'discovers <id>/SKILL.md from a skills dir',
    discoveredPdf?.source === 'file' && discoveredPdf.name === 'PDF Report',
    JSON.stringify(discoveredPdf?.id),
  );

  const directSkill = loadSkillFromPath('direct_pdf', join(skillDir, 'SKILL.md'));
  check(
    'loads a skill from a direct .md path',
    directSkill?.instructions.includes('summary table') === true,
    directSkill?.instructions.slice(0, 60),
  );

  const skillRegistry = buildSkillRegistry(
    {
      inline_skill: { description: 'Inline description', instructions: 'Follow inline rules.' },
      pdf_report: { enabled: false },
    },
    workspace,
  );
  check('inline config skill is registered', skillRegistry.inline_skill?.instructions === 'Follow inline rules.');
  check('config can disable a discovered skill', !('pdf_report' in skillRegistry));

  const skillCompany: CompanyConfig = {
    ...config,
    skills: buildSkillRegistry({}, workspace),
  };
  check(
    'workspace discovery feeds the company registry',
    skillCompany.skills.pdf_report?.name === 'PDF Report',
    Object.keys(skillCompany.skills).join(','),
  );

  const manualRole: RoleConfig = {
    ...config.roles.senior_engineer!,
    skills: ['pdf_report'],
    skillMode: 'manual',
  };
  const manualAgent = new Agent(manualRole, {
    company: skillCompany,
    factory: stubFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 2 },
    logger,
    tools: registry,
  });
  check(
    'manual mode preloads pinned instructions',
    manualAgent['systemPrompt'].includes('summary table') &&
      manualAgent['systemPrompt'].includes('SKILLS (PRELOADED)'),
    'missing preloaded section',
  );
  check('manual mode records the pinned skill', manualAgent['skillsUsed'].has('pdf_report'));
  check(
    'manual mode does not expose use_skill',
    !manualAgent.toolDefinitions.some((tool) => tool.name === 'use_skill'),
  );

  const autoRole: RoleConfig = {
    ...config.roles.senior_engineer!,
    skills: [],
    skillMode: 'auto',
  };
  const autoAgent = new Agent(autoRole, {
    company: skillCompany,
    factory: stubFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 2 },
    logger,
    tools: registry,
  });
  check(
    'auto mode injects a skill catalogue',
    autoAgent['systemPrompt'].includes('AVAILABLE SKILLS') &&
      autoAgent['systemPrompt'].includes('pdf_report'),
    'missing catalogue',
  );
  check(
    'auto mode exposes use_skill',
    autoAgent.toolDefinitions.some((tool) => tool.name === 'use_skill'),
  );

  let autoRound = 0;
  const autoFactory = {
    resolveChain: async () => {
      autoRound += 1;
      if (autoRound === 1) {
        return {
          text: '',
          toolCalls: [{ id: 'skill-1', name: 'use_skill', arguments: { id: 'pdf_report' } }],
          finishReason: 'tool_calls',
          usage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 },
          model: 'stub-model',
          provider: 'gemini',
          latencyMs: 1,
        };
      }
      return {
        text: 'applied the pdf skill',
        toolCalls: [],
        finishReason: 'stop',
        usage: { inputTokens: 20, outputTokens: 8, totalTokens: 28 },
        model: 'stub-model',
        provider: 'gemini',
        latencyMs: 1,
      };
    },
    describeChain: () => [],
  };
  const autoAgentRun = new Agent(autoRole, {
    company: skillCompany,
    factory: autoFactory as never,
    runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 2 },
    logger,
    tools: registry,
  });
  const autoRecord = await autoAgentRun.invoke({ brief: 'Build a PDF report from the notes.' });
  check('auto mode loads a skill on demand', autoRecord.skills.includes('pdf_report'), autoRecord.skills.join(','));
  check(
    'auto mode records the use_skill round',
    autoRecord.toolRounds === 1 &&
      autoRecord.tools.some((tool) => tool.name === 'use_skill' && tool.ok),
    JSON.stringify(autoRecord.tools),
  );

  process.stdout.write('\nAGENT: auto-apply action gate\n');
  const writeStub = {
    resolveChain: async () => ({
      text: '',
      toolCalls: [{ id: 'w1', name: 'write_file', arguments: { path: 'out/auto.txt', content: 'x' } }],
      finishReason: 'tool_calls',
      usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 },
      model: 'stub-model',
      provider: 'gemini',
      latencyMs: 1,
    }),
    describeChain: () => [],
  };
  const writeAgent = (autoApply: boolean) =>
    new Agent(
      { ...config.roles.senior_engineer!, skills: [], skillMode: 'auto', autoApply },
      {
        company: skillCompany,
        factory: writeStub as never,
        runtime: { ...config.runtime, workspaceDir: workspace, maxToolRounds: 2 },
        logger,
        tools: registry,
      },
    );

  const blockedRun = await writeAgent(false).invoke({ brief: 'Write the file.' });
  const blockedEntry = blockedRun.tools.find((tool) => tool.name === 'write_file');
  check(
    'autoApply=false blocks write_file until a human applies it',
    blockedRun.tools.length > 0 && !blockedEntry?.ok && /autoApply/.test(blockedEntry?.resultPreview ?? ''),
    JSON.stringify(blockedRun.tools),
  );

  const allowedRun = await writeAgent(true).invoke({ brief: 'Write the file.' });
  check('autoApply=true lets the agent apply write_file', allowedRun.tools[0]?.ok === true, JSON.stringify(allowedRun.tools));

  const pendingRun = await writeAgent(false).invoke({ brief: 'Write the file.' });
  check(
    'blocked run surfaces a pending human approval',
    pendingRun.pendingApproval !== null &&
      pendingRun.pendingApproval.tool === 'write_file' &&
      pendingRun.pendingApproval.agentId === config.roles.senior_engineer!.id &&
      pendingRun.finishReason === 'approval_pending',
    JSON.stringify(pendingRun.pendingApproval),
  );
  check('allowed run carries no pending approval', allowedRun.pendingApproval === null, JSON.stringify(allowedRun.pendingApproval));

  process.stdout.write('\nSKILLS: mode persistence via CLI helpers\n');
  const persistencePath = join(tmpdir(), 'atma-skills-selftest');
  process.env['ATMA_CONFIG'] = persistencePath;
  setAgentSkillMode('assistant', 'manual');
  const afterManual = JSON.parse(await readFile(persistencePath, 'utf8')) as {
    agents?: Record<string, { skillMode?: string; autoApply?: boolean }>;
  };
  check(
    'manual mode pins autoApply=false',
    afterManual.agents?.['assistant']?.skillMode === 'manual' && afterManual.agents?.['assistant']?.autoApply === false,
    JSON.stringify(afterManual.agents?.['assistant']),
  );

  setAgentSkillMode('assistant', 'auto');
  const afterAuto = JSON.parse(await readFile(persistencePath, 'utf8')) as {
    agents?: Record<string, { skillMode?: string; autoApply?: boolean }>;
  };
  check('auto mode pins autoApply=true', afterAuto.agents?.['assistant']?.autoApply === true, JSON.stringify(afterAuto.agents?.['assistant']));

  process.stdout.write('\nREPL: slash completion and suggestions\n');
  const [rootHits, rootLine] = completeSlash('/sk');
  check('/sk completes to /skills', rootHits.includes('/skills') && rootLine === '/sk', rootHits.join(','));
  const [subHits] = completeSlash('/skills att');
  check('/skills att completes attach', subHits.includes('/skills attach'), subHits.join(','));
  const [applySubs] = completeSlash('/apply ');
  check('/apply exposes status, cancel and help', ['status', 'cancel', 'help'].every((sub) => applySubs.includes(`/apply ${sub}`)), applySubs.join(','));
  const [allSubs] = completeSlash('/config ');
  check(
    '/config space lists subcommands',
    allSubs.includes('/config show') && allSubs.includes('/config skill'),
    allSubs.join(','),
  );
  check('misspelled /skils suggests /skills', nearestSlashCommand('/skils') === '/skills');
  check('known command gets no suggestion', nearestSlashCommand('/help') === undefined);
  check('plain text gets no suggestion', nearestSlashCommand('hello') === undefined);
  check(
    'slash tokenizer preserves quoted multi-word values',
    JSON.stringify(tokenizeCommandLine('/skills add notes --instructions "Use this skill carefully"')) ===
      JSON.stringify(['/skills', 'add', 'notes', '--instructions', 'Use this skill carefully']),
  );
  check(
    'slash tokenizer supports single quotes and escaped spaces',
    JSON.stringify(tokenizeCommandLine("set title 'hello world' path\\ with\\ spaces")) ===
      JSON.stringify(['set', 'title', 'hello world', 'path with spaces']),
  );
  await expectThrow(
    'slash tokenizer explains an unclosed quote',
    () => tokenizeCommandLine('/skills add notes --description "unfinished'),
    /Unclosed double quote/,
  );

  process.stdout.write('\nORCHESTRATOR: plan parsing\n');
  const sample = [
    '### DECISION',
    'Ship a CLI.',
    '### DELEGATION',
    '| role | brief |',
    '|------|-------|',
    '| cto | build the CLI |',
    '| qa_reviewer | audit it |',
    'RESEARCH: no',
    '### SUCCESS CRITERIA',
    '- `pnpm test` exits 0\n- CLI prints version',
  ].join('\n');

  const plan = parseCeoPlan(sample);
  check('detects RESEARCH: no', plan.needsResearch === false);
  check('extracts success criteria', plan.successCriteria === '- `pnpm test` exits 0\n- CLI prints version', JSON.stringify(plan.successCriteria));
  check('finds the CTO delegation row', plan.engineeringBrief.includes('| cto | build the CLI |'), plan.engineeringBrief);
  check('extractSection stops at next heading', extractSection(sample, 'DECISION') === 'Ship a CLI.', extractSection(sample, 'DECISION'));

  const withResearch = parseCeoPlan('### DELEGATION\n| cto | x |\nRESEARCH: yes\nRESEARCH-Q: What is the current Node LTS?');
  check('detects RESEARCH: yes + question', withResearch.needsResearch && withResearch.researchBrief.includes('Node LTS'), withResearch.researchBrief);
  check('missing section yields empty string', extractSection(sample, 'NOPE') === '');

  const answerPlan = parseCeoPlan('ACTION: answer\n### DECISION\nIt is a closure.');
  check('parses ACTION: answer and disables research', answerPlan.action === 'answer' && !answerPlan.needsResearch, JSON.stringify(answerPlan.action));
  const clarifyPlan = parseCeoPlan('ACTION: clarify\n### DECISION\nNeed details.');
  check('parses ACTION: clarify', clarifyPlan.action === 'clarify', clarifyPlan.action);
  check('defaults ACTION to build when absent', plan.action === 'build', plan.action);

  process.stdout.write('\nINTENT: local gate\n');
  const intentCases: Array<[string, string]> = [
    ['hao', 'chat'],
    ['hi there', 'chat'],
    ['thanks!', 'chat'],
    ['what can you do?', 'meta'],
    ['kamu siapa?', 'meta'],
    ['fix it', 'vague'],
    ['buat', 'vague'],
    ['apa', 'vague'],
    ['what is a closure?', 'question'],
    ['can you explain closures?', 'question'],
    ['can you build a todo app?', 'task'],
    ['bagaimana cara membuat array di JS?', 'question'],
    ['Buatkan proyek web simpel di dalam folder workspace menggunakan HTML5 dan Tailwind CSS via CDN berupa halaman landing page todo.', 'task'],
    ['build a todo app in the workspace', 'task'],
    ['tolong perbaiki file src/app.ts', 'task'],
    ['fix config file', 'task'],
    ['help me build a todo app', 'task'],
    ['install dependencies', 'vague'],
    ['show config', 'meta'],
  ];

  for (const [input, expected] of intentCases) {
    const result = classifyIntent(input);
    check(`"${input.slice(0, 42)}" -> ${expected}`, result.kind === expected, `got ${result.kind} (${result.reason})`);
  }

  const longTask =
    'Buatkan proyek web simpel di dalam folder workspace menggunakan HTML5 dan Tailwind CSS via CDN (tanpa bundler atau build step) berupa halaman landing page minimalist untuk aplikasi todo/task harian. Sertakan fitur tambah, centang selesai, filter (all/active/completed), dan hapus task yang tersimpan di localStorage, dengan tampilan bersih, responsif, dan ringan.';
  const longIntent = classifyIntent(longTask);
  check('long Indonesian prompt is a task', longIntent.kind === 'task', `${longIntent.kind} (${longIntent.reason})`);
  const receipt = renderTaskReceipt(longTask, { forced: false });
  check('task receipt keeps the full prompt', receipt.includes('ringan.') && receipt.includes(String(longTask.length)), receipt.slice(0, 200));

  process.stdout.write('\nCONFIG: single/multi and custom agents\n');
  const overrideKeys = [
    'ATMA_CONFIG',
    'ATMA_MODE',
    'ATMA_SINGLE_AGENT',
    'ATMA_FINAL_AGENT',
    'ATMA_WORKFLOW_ORDER',
  ];
  const previousEnv = Object.fromEntries(overrideKeys.map((key) => [key, process.env[key]]));
  for (const key of overrideKeys) delete process.env[key];

  const configRoot = await mkdtemp(join(tmpdir(), 'atma-config-'));
  const singleConfigPath = join(configRoot, 'single.json');
  const multiConfigPath = join(configRoot, 'multi.json');

  const baseAgents = {
    assistant: {
      title: 'Test Assistant',
      provider: 'gemini',
      fallback: [],
      tools: ['read_file', 'write_file', 'list_dir', 'run_command'],
    },
    ceo: { provider: 'gemini', fallback: [] },
    blank: { title: 'Blank Agent' },
    custom_writer: {
      title: 'Custom Writer',
      division: 'Custom',
      provider: 'groq',
      fallback: ['openrouter'],
      tools: ['write_file'],
      prompt: 'You write custom output.',
      rules: 'Custom rule.',
      outputContract: '### CUSTOM',
      temperature: 0.5,
      maxTokens: 2048,
      contextBudget: 12345,
      tokenBudget: 54321,
    },
  };

  await writeFile(
    singleConfigPath,
    JSON.stringify(
      {
        version: 1,
        mode: 'single',
        singleAgent: 'assistant',
        finalAgent: 'ceo',
        workflowOrder: ['ceo', 'cto', 'senior_engineer', 'qa_reviewer'],
        defaultProvider: 'gemini',
        runtime: {
          workspaceDir: workspace,
          runsDir: join(workspace, 'runs-single'),
          logLevel: 'silent',
          maxToolRounds: 4,
          maxAgentCallsPerRun: 12,
          allowNetworkTools: false,
        },
        agents: baseAgents,
      },
      null,
      2,
    ),
    'utf8',
  );

  process.env['ATMA_CONFIG'] = singleConfigPath;
  const singleConfig = loadCompanyConfig();
  check('default mode from config is single', singleConfig.mode === 'single', singleConfig.mode);
  check('single agent is configurable', singleConfig.singleAgent === 'assistant', singleConfig.singleAgent);
  check('final agent is configurable', singleConfig.finalAgent === 'ceo', String(singleConfig.finalAgent));
  check(
    'custom agent is loaded by id',
    singleConfig.roles.custom_writer?.provider === 'groq',
    singleConfig.roles.custom_writer?.provider,
  );
  check(
    'custom prompt/rules/contract survive',
    singleConfig.roles.custom_writer?.prompt === 'You write custom output.' &&
      singleConfig.roles.custom_writer?.rules === 'Custom rule.' &&
      singleConfig.roles.custom_writer?.outputContract === '### CUSTOM',
    JSON.stringify(singleConfig.roles.custom_writer),
  );
  check(
    'custom tools survive',
    singleConfig.roles.custom_writer?.tools.join(',') === 'write_file',
    singleConfig.roles.custom_writer?.tools.join(','),
  );
  check(
    'custom budgets survive',
    singleConfig.roles.custom_writer?.contextBudget === 12345 &&
      singleConfig.roles.custom_writer?.tokenBudget === 54321,
    `${singleConfig.roles.custom_writer?.contextBudget}/${singleConfig.roles.custom_writer?.tokenBudget}`,
  );
  check(
    'unknown agent defaults to no tools',
    singleConfig.roles.blank?.tools.length === 0 && singleConfig.roles.blank?.provider === 'gemini',
    JSON.stringify(singleConfig.roles.blank),
  );

  await writeFile(
    multiConfigPath,
    JSON.stringify(
      {
        version: 1,
        mode: 'multi',
        singleAgent: 'assistant',
        finalAgent: 'planner',
        workflowOrder: ['planner', 'builder'],
        defaultProvider: 'gemini',
        runtime: {
          workspaceDir: workspace,
          runsDir: join(workspace, 'runs-multi'),
          logLevel: 'silent',
          maxToolRounds: 4,
          maxAgentCallsPerRun: 12,
          allowNetworkTools: false,
        },
        agents: {
          assistant: baseAgents.assistant,
          planner: {
            title: 'Planner',
            provider: 'gemini',
            fallback: [],
            tools: [],
            prompt: 'Plan the work.',
          },
          builder: {
            title: 'Builder',
            provider: 'groq',
            fallback: [],
            tools: ['write_file'],
            prompt: 'Build the work.',
          },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  process.env['ATMA_CONFIG'] = multiConfigPath;
  const multiConfig = loadCompanyConfig();
  check('multi mode is opt-in via config', multiConfig.mode === 'multi', multiConfig.mode);
  check(
    'workflow order is config-driven',
    multiConfig.workflowOrder.join(',') === 'planner,builder',
    multiConfig.workflowOrder.join(','),
  );
  check('final agent can be a custom agent', multiConfig.finalAgent === 'planner', String(multiConfig.finalAgent));

  const skillConfigPath = join(configRoot, 'skills.json');
  await writeFile(
    skillConfigPath,
    JSON.stringify(
      {
        version: 1,
        mode: 'single',
        singleAgent: 'assistant',
        defaultProvider: 'gemini',
        agents: {
          assistant: {
            provider: 'gemini',
            fallback: [],
            tools: ['read_file'],
            skills: ['inline_skill', 'inline_skill', 'bad id'],
            skillMode: 'auto',
            skillBudget: 4000,
          },
        },
        skills: {
          inline_skill: {
            name: 'Inline Skill',
            description: 'Inline description',
            instructions: 'Follow inline rules.',
          },
          disabled_skill: { instructions: 'Never load this.', enabled: false },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  process.env['ATMA_CONFIG'] = skillConfigPath;
  const skillConfig = loadCompanyConfig();
  check(
    'agent skill ids are normalized and de-duplicated',
    skillConfig.roles.assistant?.skills?.join(',') === 'inline_skill',
    String(skillConfig.roles.assistant?.skills),
  );
  check('agent skill mode survives config load', skillConfig.roles.assistant?.skillMode === 'auto');
  check('agent skill budget survives config load', skillConfig.roles.assistant?.skillBudget === 4000);
  check(
    'inline skill reaches the runtime registry',
    skillConfig.skills.inline_skill?.instructions === 'Follow inline rules.' &&
      skillConfig.skills.inline_skill?.name === 'Inline Skill',
    JSON.stringify(skillConfig.skills.inline_skill),
  );
  check('disabled skill is not registered', !('disabled_skill' in skillConfig.skills));

  process.stdout.write('\nORCHESTRATOR: single vs multi\n');
  const pipelineStub = {
    resolveChain: async (params: { chain: string[] }) => ({
      text: `### RESULT\ndone via ${params.chain[0] ?? 'unknown'}\n\nVERDICT: PASS`,
      toolCalls: [],
      finishReason: 'stop',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      model: 'stub-model',
      provider: 'gemini',
      latencyMs: 1,
    }),
    describeChain: (chain: string[]) => chain.map((id) => ({ id, configured: true })),
  };

  const singleRun = new Orchestrator({
    config: { ...singleConfig, mode: 'single', singleAgent: 'assistant' },
    logger,
    tools: registry,
    factory: pipelineStub as never,
  });
  const singleReport = await singleRun.run('do the single-agent thing');
  check('single mode runs exactly one stage', singleReport.stages.length === 1, String(singleReport.stages.length));
  check(
    'single mode uses the configured agent',
    singleReport.stages[0]?.role === 'assistant',
    singleReport.stages[0]?.role,
  );
  check('single report records the mode', singleReport.mode === 'single', singleReport.mode);
  check('single run has no pending approval', singleReport.pendingApproval === null, JSON.stringify(singleReport.pendingApproval));

  const pendingSummary = renderRunSummary(
    {
      ...singleReport,
      finalReport: '# PENDING HUMAN APPLYMENT\n\nAgent assistant wants to run write_file.',
      pendingApproval: {
        agentId: 'assistant',
        tool: 'write_file',
        args: { path: 'out/x.txt', content: 'x' },
        reason: 'blocked until a human applies it',
      },
    },
    { ...singleConfig, mode: 'single', singleAgent: 'assistant' },
    'atma.config.json',
  );
  check(
    'pending report omits the duplicate FINAL REPORT box',
    !pendingSummary.includes('FINAL REPORT') && !pendingSummary.includes('PENDING HUMAN APPLYMENT'),
    pendingSummary.slice(0, 120),
  );

  let seenSystem = '';
  let seenUserText = '';
  const contextStub = {
    resolveChain: async (params: { request: { system?: string; messages?: Array<{ content: Array<{ type: string; text?: string }> }> } }) => {
      seenSystem = params.request.system ?? '';
      for (const message of params.request.messages ?? []) {
        for (const block of message.content ?? []) {
          if (block.type === 'text' && block.text) seenUserText += block.text;
        }
      }
      return {
        text: 'done',
        toolCalls: [],
        finishReason: 'stop',
        usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
        model: 'stub-model',
        provider: 'gemini',
        latencyMs: 1,
      };
    },
    describeChain: () => [],
  };
  const contextRun = new Orchestrator({
    config: { ...singleConfig, mode: 'single', singleAgent: 'assistant' },
    logger,
    factory: contextStub as never,
  });
  await contextRun.run('do the thing', undefined, 'PRIOR SESSION CONTEXT LINE');
  check(
    'prior session context reaches the agent conversation',
    seenSystem.length > 0 && seenUserText.includes('PRIOR CONTEXT FROM EARLIER IN THIS SESSION') && seenUserText.includes('PRIOR SESSION CONTEXT LINE'),
    seenUserText.slice(0, 90),
  );

  const multiRun = new Orchestrator({
    config: multiConfig,
    logger,
    tools: registry,
    factory: pipelineStub as never,
  });
  const multiReport = await multiRun.run('do the multi-agent thing');
  check(
    'multi mode walks the configured order plus final agent',
    multiReport.stages.map((stage) => stage.role).join(',') === 'planner,builder,planner',
    multiReport.stages.map((stage) => stage.role).join(','),
  );
  check(
    'multi mode runs the final agent last',
    multiReport.stages[multiReport.stages.length - 1]?.title.includes('(final)') === true,
    multiReport.stages[multiReport.stages.length - 1]?.title,
  );
  check('multi report records the mode', multiReport.mode === 'multi', multiReport.mode);

  const answerStub = {
    resolveChain: async () => ({
      text: 'ACTION: answer\n### DECISION\nIt is a closure.',
      toolCalls: [],
      finishReason: 'stop',
      usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
      model: 'stub-model',
      provider: 'gemini',
      latencyMs: 1,
    }),
    describeChain: (chain: string[]) => chain.map((id) => ({ id, configured: true })),
  };
  const earlyRun = new Orchestrator({
    config: multiConfig,
    logger,
    tools: registry,
    factory: answerStub as never,
  });
  const earlyReport = await earlyRun.run('just answer this');
  check(
    'first stage ACTION: answer stops the pipeline',
    earlyReport.stages.length === 1,
    earlyReport.stages.map((stage) => stage.role).join(','),
  );
  check('stopped run keeps the answer', earlyReport.finalReport.includes('closure'), earlyReport.finalReport.slice(0, 80));

  for (const key of overrideKeys) {
    const value = previousEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(configRoot, { recursive: true, force: true });

  await rm(workspace, { recursive: true, force: true });

  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`selftest crashed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
