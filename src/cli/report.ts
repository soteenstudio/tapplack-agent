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
 * High-signal terminal renderers for run summaries, provider routing, and
 * diagnostics. The Markdown artifacts on disk stay untouched; this module is
 * presentation only.
 */

import type { RunReport } from '../core/orchestrator.js';
import { intentLabel } from '../core/intent.js';
import type { IntentResult } from '../core/intent.js';
import type { QuickAnswer } from '../core/quick-answer.js';
import type { ProviderFactory } from '../providers/provider.factory.js';
import type { CompanyConfig } from '../types.js';
import type { TapplackGlobalConfig } from '../config/tapplack.config.js';
import {
  arrow,
  box,
  contentWidth,
  dot,
  formatDuration,
  formatTokens,
  keyValueLines,
  paint,
  padVisible,
  roleBadge,
  statusBadge,
  truncateVisible,
  unicodeEnabled,
  verdictBadge,
} from '../ui/theme.js';
import { renderCodeBlock } from './code.js';

const SECTION_NAMES = ['WHAT SHIPPED', 'EVIDENCE', 'COST', 'OPEN ISSUES', 'NEXT'];
const SECTION_TONES = {
  'WHAT SHIPPED': 'green',
  EVIDENCE: 'cyan',
  COST: 'magenta',
  'OPEN ISSUES': 'yellow',
  NEXT: 'blue',
} as const;

export function renderRunSummary(
  report: RunReport,
  config: CompanyConfig,
  configPath: string,
): string {
  const width = contentWidth(96);
  const verdict = detectVerdict(report);
  const tone = verdict === 'FAIL' ? 'red' : verdict ? 'green' : 'cyan';
  const primary = primaryRecord(report, config);
  const modeLabel =
    report.mode === 'single'
      ? `single ${paint(dot(), 'dim')} ${config.singleAgent}`
      : `multi ${paint(dot(), 'dim')} ${config.workflowOrder.join(' -> ')}${
          config.finalAgent ? ` -> ${config.finalAgent} (final)` : ''
        }`;

  const out: string[] = [];
  out.push(
    box(
      'RUN COMPLETE',
      [
        `${paint('run', 'dim')}      ${report.runId}`,
        `${paint('mode', 'dim')}     ${modeLabel}`,
        `${paint('verdict', 'dim')}  ${verdict ? verdictBadge(verdict) : paint('not reported', 'dim')}`,
        `${paint('calls', 'dim')}    ${report.totals.agentCalls} ${paint(dot(), 'dim')} ${formatTokens(
          report.totals.totalTokens,
        )} tokens ${paint(
          `(${formatTokens(report.totals.inputTokens)} in / ${formatTokens(report.totals.outputTokens)} out)`,
          'dim',
        )}`,
        `${paint('duration', 'dim')} ${formatDuration(report.totals.latencyMs)} ${paint(dot(), 'dim')} ${
          primary ? `${primary.provider}/${primary.model}` : config.name
        }`,
      ],
      { width, tone },
    ),
  );

  out.push('');
  out.push(box('STAGE LEDGER', stageLedger(report), { width, tone: 'blue' }));

  const sections = parseSections(report.finalReport);
  const hasKnownSections = SECTION_NAMES.some((name) => sections.has(name));
  // A pending gate is rendered by the REPL with a summarized action and a diff
  // preview, so the raw pending block would only duplicate it here.
  const showFinalReport = !report.pendingApproval;

  if (showFinalReport && hasKnownSections) {
    for (const name of SECTION_NAMES) {
      const body = sections.get(name) ?? '';
      out.push('');
      out.push(box(name, formatSection(name, body, report), { width, tone: SECTION_TONES[name as keyof typeof SECTION_TONES] }));
    }
  } else if (showFinalReport) {
    out.push('');
    out.push(
      box('FINAL REPORT', formatMarkdown(report.finalReport || '(no output)'), {
        width,
        tone: 'white',
      }),
    );
  }

  if (report.incidents.length > 0) {
    out.push('');
    out.push(
      box(
        'INCIDENTS',
        report.incidents.map((incident) => `${paint('WRN', 'bold', 'brightYellow')} ${incident}`),
        { width, tone: 'yellow' },
      ),
    );
  }

  out.push('');
  out.push(
    box(
      'ARTIFACTS',
      [
        `${paint('artifacts', 'dim')}  ${report.artifactsDir}`,
        `${paint('FINAL.md', 'dim')}   ${report.reportPath}`,
        `${paint('config', 'dim')}     ${configPath}`,
      ],
      { width, tone: 'cyan' },
    ),
  );

  return out.join('\n');
}

function activeAgentIds(config: CompanyConfig): string[] {
  const ids =
    config.mode === 'single'
      ? [config.singleAgent]
      : [
          ...config.workflowOrder,
          ...(config.finalAgent ? [config.finalAgent] : []),
        ];
  return [...new Set(ids)];
}

function modeLabel(config: CompanyConfig): string {
  if (config.mode === 'single') {
    return `${paint('single', 'bold', 'brightGreen')} ${paint(dot(), 'dim')} ${config.singleAgent}`;
  }
  const pipeline = config.workflowOrder.join(' -> ');
  const final = config.finalAgent ? ` -> ${config.finalAgent} (final)` : '';
  return `${paint('multi', 'bold', 'yellow')} ${paint(dot(), 'dim')} ${pipeline}${final}`;
}

export function renderProviderStatus(
  config: CompanyConfig,
  factory: ProviderFactory,
  globalConfig: TapplackGlobalConfig,
  configPath: string,
): string {
  const width = contentWidth(104);
  const inner = width - 4;
  const lines: string[] = [];

  lines.push(`${paint('mode', 'dim')} ${modeLabel(config)}`);
  lines.push('');

  for (const roleId of activeAgentIds(config)) {
    const role = config.roles[roleId];
    if (!role) continue;
    const chain = factory.describeChain([role.provider, ...role.fallback]);
    const primary = chain[0];
    const providerConfig = config.providers.find((provider) => provider.id === role.provider);
    // The effective model comes from the factory (env/config), not the static
    // catalogue default, so the status line matches what will actually run.
    const model = role.model ?? factory.get(role.provider).model ?? providerConfig?.defaultModel ?? '?';
    const chainText = chain
      .map((provider) =>
        provider.configured
          ? paint(provider.id, 'green')
          : paint(`${provider.id}*`, 'red'),
      )
      .join(paint(` ${arrow()} `, 'dim'));

    if (lines.length > 1) lines.push('');
    lines.push(
      `${padVisible(roleBadge(roleId), 18)} ${paint(role.provider, 'brightCyan')} ${paint(
        dot(),
        'dim',
      )} ${truncateVisible(model, Math.max(12, inner - 41))}  ${statusBadge(
        primary?.configured ? 'READY' : 'NO KEY',
      )}`,
    );
    lines.push(`${paint('  chain', 'dim')} ${chainText}`);

    const skillMode = role.skillMode ?? 'off';
    if (skillMode !== 'off' || (role.skills?.length ?? 0) > 0) {
      const pinned = role.skills?.length ?? 0;
      const autoApply = role.autoApply === false ? 'human' : 'auto';
      lines.push(
        `${paint('  skills', 'dim')} ${paint(skillMode, skillMode === 'auto' ? 'yellow' : 'green')}${
          pinned > 0 ? ` ${paint(dot(), 'dim')} ${pinned} pinned` : ''
        } ${paint(`apply=${autoApply}`, 'dim')}`,
      );
    }
  }

  const configuredIds = new Set<string>();
  for (const roleId of activeAgentIds(config)) {
    const role = config.roles[roleId];
    if (!role) continue;
    for (const provider of factory.describeChain([role.provider, ...role.fallback])) {
      if (provider.configured) configuredIds.add(provider.id);
    }
  }
  const ready = configuredIds.size > 0;
  const hostedReady = [...configuredIds].some((id) => id !== 'ollama');

  lines.push('');
  lines.push(...keyValueLines('config', configPath, width, 8));
  lines.push(
    `${paint('default', 'dim')} ${globalConfig.defaultProvider} ${paint(dot(), 'dim')} ${paint(
      '*',
      'red',
    )} = no key`,
  );
  lines.push(
    hostedReady
      ? paint('Ready. Fallbacks are tried left to right.', 'dim')
      : ready
        ? paint('Only keyless providers are available. Start Ollama or add a hosted key.', 'yellow')
        : paint('No provider has a key yet. Run `tapplack config key <provider>`.', 'yellow'),
  );

  return box('PROVIDER ROUTING', lines, { width, tone: ready ? 'cyan' : 'yellow' });
}

export function renderDoctor(
  config: CompanyConfig,
  globalConfig: TapplackGlobalConfig,
  configPath: string,
): string {
  const width = contentWidth(96);
  const runtime = config.runtime;
  const keyCount = Object.values(globalConfig.providers).filter(
    (provider) => provider.apiKey && provider.apiKey.trim().length > 0,
  ).length;

  return [
    box(
      'RUNTIME',
      [
        ...keyValueLines('node', process.version, width, 15),
        ...keyValueLines('platform', `${process.platform} ${process.arch}`, width, 15),
        ...keyValueLines('workspace', runtime.workspaceDir, width, 15),
        ...keyValueLines('runs', runtime.runsDir, width, 15),
        ...keyValueLines('request timeout', `${runtime.requestTimeoutMs}ms`, width, 15),
        ...keyValueLines('retry attempts', String(runtime.retryAttempts), width, 15),
        ...keyValueLines('max tool rounds', String(runtime.maxToolRounds), width, 15),
        ...keyValueLines('agent call cap', String(runtime.maxAgentCallsPerRun), width, 15),
        ...keyValueLines(
          'network tools',
          runtime.allowNetworkTools ? paint('ENABLED', 'bold', 'yellow') : 'disabled',
          width,
          15,
        ),
        ...keyValueLines('log level', runtime.logLevel, width, 15),
      ],
      { width, tone: 'blue' },
    ),
    '',
    box(
      'CONFIG',
      [
        ...keyValueLines('path', configPath, width, 7),
        ...keyValueLines('source', 'global JSON (env vars override when set)', width, 7),
        ...keyValueLines('mode', config.mode === 'single' ? 'single agent' : 'multi agent', width, 7),
        ...keyValueLines('single agent', config.singleAgent, width, 7),
        ...keyValueLines('final agent', config.finalAgent ?? '(none)', width, 7),
        ...keyValueLines('workflow', config.workflowOrder.join(' -> ') || '(none)', width, 7),
        ...keyValueLines('default', globalConfig.defaultProvider, width, 7),
        ...keyValueLines(
          'keys',
          `${keyCount} provider key${keyCount === 1 ? '' : 's'} set`,
          width,
          7,
        ),
      ],
      { width, tone: 'cyan' },
    ),
    '',
    box(
      'SAFETY',
      [
        '- file tools are confined to the workspace; path escapes are rejected',
        '- run_command uses an argument array only, never a shell',
        '- command binaries are whitelisted; network installs stay opt-in',
        '- provider keys are read from the global config or explicit env vars',
      ],
      { width, tone: 'green' },
    ),
  ].join('\n');
}

function stageLedger(report: RunReport): string[] {
  const roleWidth = 18;
  const modelWidth = 26;
  const tokenWidth = 9;
  const timeWidth = 8;
  const lines: string[] = [
    paint(
      `${padVisible('ROLE', roleWidth)} ${padVisible('PROVIDER / MODEL', modelWidth)} ${padVisible(
        'TOKENS',
        tokenWidth,
        'right',
      )} ${padVisible('TIME', timeWidth, 'right')} STATUS`,
      'dim',
    ),
  ];

  for (const stage of report.stages) {
    const status = stage.skipped
      ? 'SKIP'
      : stage.record.finishReason === 'error'
        ? 'ERROR'
        : 'OK';
    const model = `${stage.record.provider}/${stage.record.model}`;
    lines.push(
      `${padVisible(roleBadge(stage.role), roleWidth)} ${padVisible(
        truncateVisible(model, modelWidth),
        modelWidth,
      )} ${padVisible(formatTokens(stage.record.totalTokens), tokenWidth, 'right')} ${padVisible(
        formatDuration(stage.record.latencyMs),
        timeWidth,
        'right',
      )} ${statusBadge(status)}`,
    );
    if (stage.skipped) {
      const arrow = unicodeEnabled() ? '↳' : '->';
      lines.push(`  ${paint(`${arrow} ${truncateVisible(stage.skipped, 80)}`, 'dim')}`);
    }
  }

  return lines;
}

function primaryRecord(report: RunReport, config: CompanyConfig): RunReport['stages'][number]['record'] | undefined {
  const stages = report.stages.filter((stage) => !stage.skipped);
  if (report.mode === 'single') return stages[0]?.record;
  if (config.finalAgent) {
    const final = [...stages].reverse().find((stage) => stage.role === config.finalAgent);
    if (final) return final.record;
  }
  return stages[stages.length - 1]?.record;
}

function detectVerdict(report: RunReport): string | null {
  for (const stage of [...report.stages].reverse()) {
    if (stage.skipped) continue;
    const match = /VERDICT\s*:\s*(PASS WITH ISSUES|PASS|FAIL)/i.exec(stage.record.output);
    if (match?.[1]) return match[1].toUpperCase();
  }
  return null;
}

function parseSections(markdown: string): Map<string, string> {
  const sections = new Map<string, string>();
  const headingRe = /^#{1,6}\s+(.+?)\s*$/gm;
  const headings = [...markdown.matchAll(headingRe)];

  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    if (!heading || heading.index === undefined) continue;
    const rawName = heading[1] ?? '';
    const name = rawName
      .replace(/^[\d.)\s-]+/, '')
      .replace(/[*_`]/g, '')
      .trim()
      .toUpperCase();
    const start = heading.index + heading[0].length;
    const next = headings[index + 1];
    const end = next?.index ?? markdown.length;
    sections.set(name, markdown.slice(start, end).trim());
  }

  return sections;
}

function formatSection(name: string, body: string, report: RunReport): string[] {
  if (name === 'COST') {
    const measured = `${paint('measured', 'dim')}  ${formatTokens(
      report.totals.totalTokens,
    )} tokens ${paint(dot(), 'dim')} ${formatDuration(report.totals.latencyMs)} ${paint(
      dot(),
      'dim',
    )} ${report.totals.agentCalls} calls`;
    const content = formatMarkdown(body || '(not reported)');
    return [measured, '', ...content];
  }
  return formatMarkdown(body || '(not reported)');
}

function formatMarkdown(markdown: string): string[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;
  let fenceLanguage = '';
  let fenceLines: string[] = [];

  const flushFence = (): void => {
    if (fenceLines.length === 0 && fenceLanguage.length === 0) return;
    if (out.length > 0 && out[out.length - 1] !== '') out.push('');
    out.push(
      ...renderCodeBlock(fenceLines, fenceLanguage, {
        width: Math.max(24, contentWidth(96) - 8),
      }),
    );
    out.push('');
    fenceLines = [];
    fenceLanguage = '';
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    if (line.startsWith('```')) {
      if (inFence) {
        flushFence();
        inFence = false;
      } else {
        inFence = true;
        fenceLanguage = line.slice(3).trim();
      }
      continue;
    }

    if (inFence) {
      fenceLines.push(rawLine);
      continue;
    }

    if (line.trim().length === 0) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      out.push('');
      out.push(paint(stripInlineMarkdown(heading[2] ?? '').toUpperCase(), 'bold', 'white'));
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const bullet = unicodeBullet();
      out.push(`${bullet} ${stripInlineMarkdown(line.replace(/^\s*[-*+]\s+/, ''))}`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      out.push(stripInlineMarkdown(line.trim()));
      continue;
    }

    // Markdown table separators are noise in the terminal; data rows remain.
    if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line)) continue;
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((cell) => stripInlineMarkdown(cell.trim()))
        .filter((cell) => cell.length > 0);
      out.push(`${paint(dot(), 'dim')} ${cells.join(` ${paint(dot(), 'dim')} `)}`);
      continue;
    }

    out.push(stripInlineMarkdown(line));
  }

  if (inFence) flushFence();

  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.length > 0 ? out : [paint('(not reported)', 'dim')];
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1');
}

function unicodeBullet(): string {
  return unicodeEnabled() ? '•' : '-';
}

/* -------------------------------------------------------------------------- */
/* Intent gate presentation                                                   */
/* -------------------------------------------------------------------------- */

export function renderIntentTriage(intent: IntentResult): string {
  const width = contentWidth(96);
  const tone =
    intent.kind === 'task' ? 'green' : intent.kind === 'question' ? 'cyan' : 'yellow';

  return box(
    'INTENT GATE',
    [
      `${paint('intent', 'dim')}      ${paint(intentLabel(intent.kind), 'bold', tone)}`,
      `${paint('confidence', 'dim')}  ${Math.round(intent.confidence * 100)}%`,
      `${paint('reason', 'dim')}      ${intent.reason}`,
      `${paint('action', 'dim')}      ${intentAction(intent.kind)}`,
    ],
    { width, tone },
  );
}

function intentAction(kind: IntentResult['kind']): string {
  switch (kind) {
    case 'chat':
    case 'meta':
      return `reply locally ${dot()} 0 provider calls`;
    case 'vague':
      return `ask for clarification ${dot()} 0 provider calls`;
    case 'question':
      return 'answer in one provider call';
    case 'task':
      return 'run the configured workflow';
  }
}

/** Full, wrapped copy of the task so long prompts are never shown truncated. */
export function renderTaskReceipt(task: string, options: { forced: boolean }): string {
  const width = contentWidth(96);
  const lines = [
    `${paint('chars', 'dim')}  ${task.length}`,
    `${paint('gate', 'dim')}   ${
      options.forced
        ? paint('bypassed (--force)', 'bold', 'yellow')
        : paint('passed · actionable task', 'bold', 'brightGreen')
    }`,
    '',
    ...task.replace(/\r\n/g, '\n').split('\n'),
  ];

  return box('TASK RECEIPT', lines, { width, tone: 'cyan' });
}

export function renderIntentReply(intent: IntentResult): string {
  const width = contentWidth(96);
  const id = intent.language === 'id';

  if (intent.kind === 'chat') {
    return box(
      'TAPPLACK',
      id
        ? [
            'Halo. Saya Tapplack.',
            'Sapaan tidak saya jalankan sebagai workflow penuh, jadi tidak ada file yang dibuat dan tidak ada kuota yang terpakai.',
            '',
            'Kasih tugas konkret, misalnya:',
            paint('  tapplack start "buat landing page todo di folder workspace"', 'bold'),
            '',
            paint('Mau tetap paksa jalan? tambahkan --force.', 'dim'),
          ]
        : [
            'Hey. I am Tapplack.',
            'Small talk does not run the full workflow, so no files are written and no quota is spent.',
            '',
            'Give me a concrete task, for example:',
            paint('  tapplack start "build a todo landing page in the workspace"', 'bold'),
            '',
            paint('Want to force it anyway? add --force.', 'dim'),
          ],
      { width, tone: 'yellow' },
    );
  }

  if (intent.kind === 'meta') {
    return box(
      id ? 'KEMAMPUAN' : 'CAPABILITIES',
      id
        ? [
            'Saya Tapplack, CLI agent untuk mengerjakan task software.',
            '',
            'Routing:',
            `${paint('chat / meta / vague', 'bold')}  dijawab lokal, 0 provider call`,
            `${paint('pertanyaan', 'bold')}            dijawab dalam 1 provider call`,
            `${paint('task nyata', 'bold')}            dijalankan oleh agent yang dikonfigurasi`,
            '',
            'Perintah:',
            `${paint('tapplack start "task"', 'bold')}   jalankan task`,
            `${paint('tapplack status', 'bold')}         cek provider`,
            `${paint('tapplack config', 'bold')}         lihat/ubah config`,
            `${paint('tapplack doctor', 'bold')}         diagnostik`,
            `${paint('tapplack help', 'bold')}           bantuan`,
          ]
        : [
            'I am Tapplack, a CLI agent for software tasks.',
            '',
            'Routing:',
            `${paint('chat / meta / vague', 'bold')}  answered locally, 0 provider calls`,
            `${paint('question', 'bold')}             answered in one provider call`,
            `${paint('real task', 'bold')}            run by the configured agent(s)`,
            '',
            'Commands:',
            `${paint('tapplack start "task"', 'bold')}   run a task`,
            `${paint('tapplack status', 'bold')}         check providers`,
            `${paint('tapplack config', 'bold')}         inspect/edit config`,
            `${paint('tapplack doctor', 'bold')}         diagnostics`,
            `${paint('tapplack help', 'bold')}           help`,
          ],
      { width, tone: 'cyan' },
    );
  }

  return box(
    id ? 'PERLU DETAIL' : 'NEED DETAIL',
    id
      ? [
          'Permintaan ini masih terlalu umum untuk dikerjakan tanpa menebak.',
          '',
          'Tolong jelaskan:',
          `${unicodeBullet()} hasil akhir yang diinginkan`,
          `${unicodeBullet()} file/folder target (default: workspace)`,
          `${unicodeBullet()} teknologi atau batasan penting`,
          '',
          'Contoh:',
          paint('  tapplack start "buat halaman todo sederhana dengan HTML + Tailwind CDN di workspace"', 'bold'),
          '',
          paint('Kalau memang mau saya menebak, jalankan dengan --force.', 'dim'),
        ]
      : [
          'This request is too general to act on without guessing.',
          '',
          'Tell me:',
          `${unicodeBullet()} the concrete outcome you want`,
          `${unicodeBullet()} the target file/folder (default: workspace)`,
          `${unicodeBullet()} any technology or constraint that matters`,
          '',
          'Example:',
          paint('  tapplack start "build a simple todo page with HTML + Tailwind CDN in the workspace"', 'bold'),
          '',
          paint('If you really want me to guess, run it with --force.', 'dim'),
        ],
    { width, tone: 'yellow' },
  );
}

export function renderQuickAnswer(answer: QuickAnswer): string {
  const width = contentWidth(96);
  return box(
    'ANSWER',
    [
      ...answer.text.replace(/\r\n/g, '\n').split('\n'),
      '',
      paint(
        `${answer.provider}/${answer.model} ${dot()} ${formatTokens(
          answer.totalTokens,
        )} tokens ${dot()} ${formatDuration(answer.latencyMs)}`,
        'dim',
      ),
    ],
    { width, tone: 'green' },
  );
}

export function renderQuickAnswerError(intent: IntentResult, error: unknown): string {
  const width = contentWidth(96);
  const message = error instanceof Error ? error.message : String(error);
  const id = intent.language === 'id';

  return box(
    id ? 'JAWABAN TERTUNDA' : 'ANSWER UNAVAILABLE',
    id
      ? [
          'Pertanyaan ini butuh satu provider call, tetapi tidak ada provider yang berhasil.',
          '',
          ...message
            .replace(/\r\n/g, '\n')
            .split('\n')
            .slice(0, 20)
            .map((line) => paint(line, 'dim')),
          '',
          'Coba:',
          `${paint('tapplack status', 'bold')}              cek provider`,
          `${paint('tapplack config key gemini', 'bold')}    set API key`,
        ]
      : [
          'This question needs one provider call, but no provider succeeded.',
          '',
          ...message
            .replace(/\r\n/g, '\n')
            .split('\n')
            .slice(0, 20)
            .map((line) => paint(line, 'dim')),
          '',
          'Try:',
          `${paint('tapplack status', 'bold')}              check providers`,
          `${paint('tapplack config key gemini', 'bold')}    set an API key`,
        ],
    { width, tone: 'yellow' },
  );
}
