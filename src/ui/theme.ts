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
 * Terminal presentation primitives.
 *
 * All styling degrades gracefully: non-TTY output, `NO_COLOR`, and terminals
 * without reliable UTF-8 get plain text / ASCII borders instead of escape
 * sequences or box-drawing characters.
 */

export type Tone =
  | 'reset'
  | 'bold'
  | 'dim'
  | 'italic'
  | 'underline'
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'gray'
  | 'brightRed'
  | 'brightGreen'
  | 'brightYellow'
  | 'brightBlue'
  | 'brightMagenta'
  | 'brightCyan'
  | 'brightWhite';

const CODES: Record<Tone, string> = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',
  black: '\x1b[30m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  brightRed: '\x1b[91m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightBlue: '\x1b[94m',
  brightMagenta: '\x1b[95m',
  brightCyan: '\x1b[96m',
  brightWhite: '\x1b[97m',
};

const RESET = '\x1b[0m';
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const ANSI_TOKEN_RE = /\x1b\[[0-9;]*m|[^\s\x1b]+|\s+/g;

export interface RoleStyle {
  label: string;
  tone: Tone;
}

const ROLE_STYLES: Record<string, RoleStyle> = {
  assistant: { label: 'ASSISTANT', tone: 'brightGreen' },
  ceo: { label: 'CEO', tone: 'magenta' },
  researcher: { label: 'RESEARCHER', tone: 'cyan' },
  cto: { label: 'CTO', tone: 'blue' },
  senior_engineer: { label: 'SENIOR_ENGINEER', tone: 'green' },
  qa_reviewer: { label: 'QA_REVIEWER', tone: 'yellow' },
  orchestrator: { label: 'ORCHESTRATOR', tone: 'white' },
  company: { label: 'TAPPLACK', tone: 'brightMagenta' },
  tapplack: { label: 'TAPPLACK', tone: 'brightMagenta' },
};

export function colorEnabled(): boolean {
  if (process.env['NO_COLOR'] !== undefined && process.env['NO_COLOR'] !== '') return false;
  const force = process.env['FORCE_COLOR'];
  if (force !== undefined && force !== '' && force !== '0' && force !== 'false') return true;
  if (!process.stdout.isTTY) return false;
  if (process.env['TERM'] === 'dumb') return false;
  return true;
}

export function unicodeEnabled(): boolean {
  if (process.env['TAPPLACK_ASCII'] === '1') return false;
  if (process.env['TAPPLACK_UNICODE'] === '1') return true;
  if (!process.stdout.isTTY) return false;
  if (process.env['TERM'] === 'dumb') return false;
  if (process.platform === 'win32') {
    return Boolean(
      process.env['WT_SESSION'] ||
        process.env['TERM_PROGRAM'] ||
        process.env['ConEmuANSI'] ||
        process.env['ANSICON'],
    );
  }
  return true;
}

export function paint(text: string, ...tones: Tone[]): string {
  if (!colorEnabled() || tones.length === 0) return text;
  const prefix = tones.map((tone) => CODES[tone]).join('');
  return `${prefix}${text}${RESET}`;
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function visibleLength(text: string): number {
  return stripAnsi(text).length;
}

export function padVisible(text: string, width: number, align: 'left' | 'right' = 'left'): string {
  const length = visibleLength(text);
  if (length >= width) return text;
  const padding = ' '.repeat(width - length);
  return align === 'right' ? `${padding}${text}` : `${text}${padding}`;
}

export function truncateVisible(text: string, width: number): string {
  if (visibleLength(text) <= width) return text;
  if (width <= 1) return '';
  const [head] = splitVisible(text, width - 1);
  const reset = stripAnsi(text) !== text && !head.endsWith(RESET) ? RESET : '';
  return `${head}${reset}${unicodeEnabled() ? '…' : '~'}`;
}

export function terminalWidth(): number {
  const columns = process.stdout.columns ?? 0;
  return columns > 0 ? columns : 80;
}

export function contentWidth(max = 96): number {
  return Math.max(36, Math.min(max, terminalWidth() - 2));
}

export function roleStyle(role: string): RoleStyle {
  return ROLE_STYLES[role] ?? { label: role.toUpperCase(), tone: 'gray' };
}

/** Separator that stays readable in ASCII-only terminals. */
export function dot(): string {
  return unicodeEnabled() ? '·' : '-';
}

/** Arrow that stays readable in ASCII-only terminals. */
export function arrow(): string {
  return unicodeEnabled() ? '→' : '->';
}

export function roleBadge(role: string): string {
  const style = roleStyle(role);
  return paint(`[${style.label}]`, 'bold', style.tone);
}

export function levelBadge(level: 'debug' | 'info' | 'warn' | 'error' | 'success'): string {
  const map: Record<typeof level, { tag: string; tone: Tone }> = {
    debug: { tag: 'DBG', tone: 'gray' },
    info: { tag: 'INF', tone: 'brightCyan' },
    warn: { tag: 'WRN', tone: 'brightYellow' },
    error: { tag: 'ERR', tone: 'brightRed' },
    success: { tag: 'OK', tone: 'brightGreen' },
  };
  const entry = map[level];
  return paint(`[${entry.tag}]`, 'bold', entry.tone);
}

export function statusBadge(status: string): string {
  const normalized = status.toUpperCase();
  if (normalized.includes('FAIL') || normalized.includes('ERROR') || normalized.includes('NO KEY')) {
    return paint(normalized, 'bold', 'brightRed');
  }
  if (normalized.includes('ISSUE') || normalized.includes('SKIP') || normalized.includes('WARN')) {
    return paint(normalized, 'bold', 'brightYellow');
  }
  if (normalized.includes('PASS') || normalized === 'OK' || normalized === 'READY' || normalized === 'DONE') {
    return paint(normalized, 'bold', 'brightGreen');
  }
  return paint(normalized, 'bold', 'gray');
}

export function verdictBadge(verdict: string): string {
  return statusBadge(verdict);
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 10_000) return `${Math.round(value / 1_000)}k`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1_000);
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

interface BoxChars {
  tl: string;
  tr: string;
  bl: string;
  br: string;
  h: string;
  v: string;
}

function boxChars(): BoxChars {
  return unicodeEnabled()
    ? { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' }
    : { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' };
}

/**
 * Draw a width-safe box around pre-formatted lines. ANSI colors are preserved
 * and long content is wrapped to the inner width.
 */
export function box(
  title: string,
  lines: string[],
  options: { width?: number; tone?: Tone } = {},
): string {
  const chars = boxChars();
  const width = Math.max(36, Math.min(options.width ?? contentWidth(96), terminalWidth()));
  const inner = width - 4;
  const tone = options.tone ?? 'gray';
  const label = title.trim().length > 0 ? ` ${title.trim().toUpperCase()} ` : '';
  const topFill = Math.max(0, width - 3 - visibleLength(label));
  const border = (text: string): string => paint(text, 'dim', tone);

  const out: string[] = [];
  const topLine =
    border(`${chars.tl}${chars.h}`) +
    (label ? paint(label, 'bold', tone) : '') +
    border(`${chars.h.repeat(topFill)}${chars.tr}`);
  out.push(topLine);

  const wrapped = lines.length > 0 ? lines.flatMap((line) => wrapAnsi(line, inner)) : [''];
  for (const line of wrapped) {
    out.push(
      `${border(chars.v)} ${padVisible(line, inner)} ${border(chars.v)}`,
    );
  }

  out.push(border(`${chars.bl}${chars.h.repeat(Math.max(0, width - 2))}${chars.br}`));
  return out.join('\n');
}

export function divider(label?: string): string {
  const width = contentWidth(96);
  const char = unicodeEnabled() ? '─' : '-';
  if (!label || label.trim().length === 0) return paint(char.repeat(width), 'dim');
  const text = ` ${label.trim()} `;
  const side = Math.max(0, Math.floor((width - visibleLength(text)) / 2));
  const right = Math.max(0, width - side - visibleLength(text));
  return `${paint(char.repeat(side), 'dim')}${paint(text, 'bold', 'gray')}${paint(char.repeat(right), 'dim')}`;
}

export function wrapAnsi(text: string, width: number): string[] {
  if (width <= 0) return [text];
  if (visibleLength(text) <= width) return [text];

  const lines: string[] = [];
  let line = '';
  let lineLength = 0;
  let active = '';

  const pushLine = (): void => {
    if (line.length === 0) return;
    const needsReset = active.length > 0 && !line.endsWith(RESET);
    lines.push(needsReset ? `${line}${RESET}` : line);
    line = active;
    lineLength = 0;
  };

  const tokens = text.match(ANSI_TOKEN_RE) ?? [text];
  for (const token of tokens) {
    if (token.startsWith('\x1b[')) {
      line += token;
      active = token === RESET ? '' : `${active}${token}`;
      continue;
    }

    if (/^\s+$/.test(token)) {
      if (lineLength === 0) continue;
      if (lineLength + token.length > width) {
        pushLine();
      } else {
        line += token;
        lineLength += token.length;
      }
      continue;
    }

    let word = token;
    if (lineLength + visibleLength(word) > width && lineLength > 0) pushLine();

    while (visibleLength(word) > width) {
      const [head, tail] = splitVisible(word, width);
      lines.push(`${active}${head}${active ? RESET : ''}`);
      word = tail;
    }

    line += word;
    lineLength += visibleLength(word);
  }

  if (lineLength > 0 || line.length > 0) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

function splitVisible(text: string, width: number): [string, string] {
  let visible = 0;
  let index = 0;
  while (index < text.length) {
    if (text.startsWith('\x1b[', index)) {
      const match = /^\x1b\[[0-9;]*m/.exec(text.slice(index));
      if (match) {
        index += match[0].length;
        continue;
      }
    }
    if (visible >= width) break;
    visible += 1;
    index += 1;
  }
  return [text.slice(0, index), text.slice(index)];
}

const BANNER_UNICODE = [
  '████████╗ █████╗ ██████╗ ██████╗ ██╗      █████╗  ██████╗██╗  ██╗',
  '╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██║     ██╔══██╗██╔════╝██║ ██╔╝',
  '   ██║   ███████║██████╔╝██████╔╝██║     ███████║██║     █████╔╝ ',
  '   ██║   ██╔══██║██╔═══╝ ██╔═══╝ ██║     ██╔══██║██║     ██╔═██╗ ',
  '   ██║   ██║  ██║██║     ██║     ███████╗██║  ██║╚██████╗██║  ██╗',
  '   ╚═╝   ╚═╝  ╚═╝╚═╝     ╚═╝     ╚══════╝╚═╝  ╚═╝ ╚═════╝╚═╝  ╚═╝',
  '                        A G E N T',
];

const BANNER_ASCII = [
  ' _____  _    ____  ____  _     _    ____ _  __ ',
  '|_   _|/ \\  |  _ \\|  _ \\| |   / \\  / ___| |/ / ',
  '  | | / _ \\ | |_) | |_) | |  / _ \\| |   | \' /  ',
  '  | |/ ___ \\|  __/|  __/| |_/ ___ \\ |___| . \\  ',
  '  |_/_/   \\_\\_|   |_|   |____/_/   \\_\\____|_|\\_\\ ',
  '                   A G E N T',
];

export function banner(): string {
  const lines = unicodeEnabled() ? BANNER_UNICODE : BANNER_ASCII;
  const tones: Tone[] = ['magenta', 'magenta', 'brightMagenta', 'blue', 'brightBlue', 'cyan', 'brightGreen'];
  const art = lines
    .map((line, index) => paint(line, 'bold', tones[index] ?? 'cyan'))
    .join('\n');
  return `${art}\n${paint(`  autonomous software delivery  ${dot()}  terminal command center`, 'dim')}`;
}

export interface HeaderInfo {
  workspace: string;
  configPath: string;
  mode?: string;
  provider: string;
  routing: string;
}

export function renderHeader(info: HeaderInfo): string {
  const width = contentWidth(96);
  const lines = [
    ...keyValueLines('workspace', info.workspace, width, 9),
    ...keyValueLines('config', info.configPath, width, 9),
    ...(info.mode ? keyValueLines('mode', info.mode, width, 9) : []),
    ...keyValueLines('provider', info.provider, width, 9),
    ...keyValueLines('routing', info.routing, width, 9),
  ];

  return [
    banner(),
    '',
    box('SESSION', lines, { width, tone: 'cyan' }),
  ].join('\n');
}

/**
 * Render a labelled value that fits inside a box of `boxWidth` columns.
 * Long values move to indented continuation lines instead of being cut off.
 * `minLabelWidth` keeps repeated rows visually aligned.
 */
export function keyValueLines(
  label: string,
  value: string,
  boxWidth: number,
  minLabelWidth = 0,
): string[] {
  const inner = boxWidth - 4;
  const labelText =
    minLabelWidth > 0
      ? padVisible(paint(label, 'dim'), minLabelWidth)
      : paint(label, 'dim');
  const prefix = `${labelText}  `;
  if (visibleLength(prefix) + visibleLength(value) <= inner) {
    return [`${prefix}${value}`];
  }

  const wrapped = wrapAnsi(value, Math.max(8, inner - 2));
  return [labelText, ...wrapped.map((line) => `  ${line}`)];
}

export function row(cells: Array<{ text: string; width: number; align?: 'left' | 'right' }>): string {
  return cells
    .map((cell) => padVisible(truncateVisible(cell.text, cell.width), cell.width, cell.align))
    .join(' ');
}
