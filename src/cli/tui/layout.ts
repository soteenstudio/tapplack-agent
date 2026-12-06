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
 * Pure viewport layout. Turns {@link TuiState} into a fixed `height`×`width`
 * grid plus an optional cursor position, so the terminal writer can repaint the
 * whole screen in place without scrolling.
 *
 * Chrome layout (top to bottom):
 *   1. header / tab bar (banner when the terminal is big enough, tabs otherwise)
 *   2. content (fills the remaining rows)
 *   3. status bar (provider, tokens, phase, latest temp error path)
 *   4. input bar (always the same row)
 *   5. shortcut hint bar
 *
 * The header renders a `Tapplack Agent` banner only when the terminal has
 * enough rows and columns that the banner plus the status bar, content and
 * input bar still fit; narrow terminals skip the banner and keep the compact
 * tab bar so core content is never pushed off-screen.
 */

import { paint, stripAnsi, truncateVisible, visibleLength } from '../../ui/theme.js';
import { slashMenu, type SlashMenu } from '../slash.js';
import {
  VIEW_ORDER,
  VIEW_TITLES,
  type LogEntry,
  type TuiState,
  type ViewId,
} from './state.js';

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ViewportOptions extends ViewportSize {
  now?: number;
}

export interface CursorPosition {
  /** 0-based row inside the frame. */
  row: number;
  /** 0-based column inside the frame. */
  col: number;
}

export interface Frame {
  lines: string[];
  cursor?: CursorPosition;
}

export interface ScrollWindow {
  start: number;
  end: number;
  visible: number;
  offset: number;
  maxOffset: number;
}

/** Banner title shown at the top of the viewport when there is room. */
export const BANNER = 'Tapplack Agent';

/** Minimum rows for the banner + status + content + input + hints to fit. */
export const BANNER_MIN_ROWS = 8;

/** Minimum columns for the banner line (plus tab bar) to stay readable. */
export const BANNER_MIN_WIDTH = 40;

/**
 * The banner only renders when the terminal is tall and wide enough that the
 * banner row, the status bar, the content viewport and the input bar all still
 * have room. Narrow or short terminals fall back to the compact tab bar header.
 */
export function shouldShowBanner(width: number, height: number): boolean {
  return width >= BANNER_MIN_WIDTH && height >= BANNER_MIN_ROWS;
}

/** Window into a list pinned to the bottom, with an offset measured upwards. */
export function computeScrollWindow(
  total: number,
  height: number,
  offsetFromBottom: number,
): ScrollWindow {
  const safeTotal = Math.max(0, total);
  const visible = Math.max(0, Math.min(height, safeTotal));
  const maxOffset = Math.max(0, safeTotal - visible);
  const offset = Math.max(0, Math.min(offsetFromBottom, maxOffset));
  const end = safeTotal - offset;
  const start = Math.max(0, end - visible);
  return { start, end, visible, offset, maxOffset };
}

export function viewTitle(view: ViewId): string {
  return VIEW_TITLES[view];
}

/** Number of rows used by chrome (header + status + input + hints). */
export const CHROME_ROWS = 4;

/** Render the frame plus the cursor position for the input bar. */
export function renderFrame(state: TuiState, options: ViewportOptions): Frame {
  const width = Math.max(20, Math.floor(options.width) || 80);
  const height = Math.max(6, Math.floor(options.height) || 24);
  const now = options.now ?? Date.now();
  // The input bar grows with the draft (Shift+Enter newlines); everything else
  // shrinks to keep the frame exactly `height` rows.
  const inputRows = inputRowCount(state, height);
  // Slash-command list: sits directly above the input bar and, like a growing
  // draft, takes its rows from the content area.
  const menu = activeSlashMenu(state);
  const menuIndex = menu ? clampSlashIndex(state, menu) : 0;
  const popupRows = menu ? Math.max(0, Math.min(menu.items.length, MAX_POPUP_ROWS, height - 4 - inputRows)) : 0;
  const contentHeight = Math.max(1, height - (CHROME_ROWS - 1) - inputRows - popupRows);

  const header = fitLine(renderHeader(state, width, height, now), width);
  const status = fitLine(renderStatusBar(state, width, now), width);
  const content = fitBody(buildBody(state, width, contentHeight, now), contentHeight, width);
  const selected = menu?.items[menuIndex];
  const typed = state.input.value;
  // Grey "clue" completing the highlighted command, only when typing at the end.
  const ghost =
    menu && selected && state.input.cursor >= typed.length && selected.value.toLowerCase().startsWith(typed.toLowerCase())
      ? selected.value.slice(typed.length)
      : '';
  const input = renderInput(state, width, inputRows, ghost);
  const popup = menu ? renderSlashPopup(menu, menuIndex, width, popupRows) : [];
  const hints = fitLine(renderHints(state, menu !== null), width);

  const lines = [header, ...content, status, ...popup, ...input.lines, hints];
  // The input block sits directly above the hints row.
  const inputTop = lines.length - 1 - inputRows;
  const cursor: CursorPosition | undefined = inputIsLive(state)
    ? { row: inputTop + input.cursorRow, col: Math.min(width - 1, Math.max(0, input.cursorCol)) }
    : undefined;

  return { lines, ...(cursor ? { cursor } : {}) };
}

/** The input bar takes keys (and shows a caret) only when it really is live. */
function inputIsLive(state: TuiState): boolean {
  return state.prompting && (state.view !== 'config' || state.configEditing);
}

/** Render exactly `height` lines of `width` columns (cursor omitted). */
export function renderViewport(state: TuiState, options: ViewportOptions): string[] {
  return renderFrame(state, options).lines;
}

/* -------------------------------------------------------------------------- */
/* Header                                                                     */
/* -------------------------------------------------------------------------- */

function renderHeader(state: TuiState, width: number, height: number, now: number): string {
  const tabs = VIEW_ORDER.map((view) => {
    const title = VIEW_TITLES[view];
    return view === state.view
      ? paint(`● ${title}`, 'bold', 'brightCyan')
      : paint(title, 'dim');
  }).join(paint('  ', 'dim'));

  const badge = phaseBadge(state, now);
  const suffix = badge ? `   ${badge}` : '';
  const brand = shouldShowBanner(width, height)
    ? paint(BANNER, 'bold', 'brightMagenta')
    : paint('TAPPLACK', 'bold', 'brightMagenta');
  const line = `${brand}  ${tabs}${suffix}`;
  return truncateVisible(line, width);
}

function phaseBadge(state: TuiState, now: number): string {
  const ex = state.execution;
  if (ex.active || ex.phase === 'running') {
    return paint(`● ${formatElapsed(elapsed(ex, now))}`, 'bold', 'yellow');
  }
  if (ex.phase === 'done') return paint('✓ done', 'bold', 'brightGreen');
  if (ex.phase === 'timeout') return paint('⏱ timeout', 'bold', 'yellow');
  if (ex.phase === 'failed') return paint('✗ failed', 'bold', 'brightRed');
  if (state.approval.pending) return paint('! approval', 'bold', 'brightYellow');
  return paint('ready', 'dim');
}

/* -------------------------------------------------------------------------- */
/* Content                                                                    */
/* -------------------------------------------------------------------------- */

function buildBody(state: TuiState, width: number, height: number, now: number): string[] {
  switch (state.view) {
    case 'execution':
      return executionBody(state, width, height, now);
    case 'approval':
      return approvalBody(state, width, height);
    case 'logs':
      return logsBody(state, width, height);
    case 'menu':
      return menuBody(state, width, height);
    case 'config':
      return configBody(state, width, height);
    case 'main':
    default:
      return mainBody(state, width, height);
  }
}

function mainBody(state: TuiState, width: number, height: number): string[] {
  const lines: string[] = [];
  const ex = state.execution;
  const bits: string[] = [phaseText(ex)];
  if (ex.label) bits.push(truncateVisible(ex.label, Math.max(12, width - 28)));
  if (state.approval.pending) bits.push(paint('approval pending', 'brightYellow'));
  if (state.errors.length > 0) {
    bits.push(paint(`${state.errors.length} error${state.errors.length === 1 ? '' : 's'}`, 'brightRed'));
  }
  lines.push(truncateVisible(bits.join(paint(' · ', 'dim')), width));

  const window = computeScrollWindow(state.output.length, Math.max(1, height - 2), state.mainScroll);
  lines.push(
    `${paint('OUTPUT', 'bold', 'cyan')} ${paint(
      `${window.start}-${window.end}/${state.output.length}${
        window.offset > 0 ? ` (scrolled ${window.offset})` : ''
      } · PgUp/PgDn · /logs for details`,
      'dim',
    )}`,
  );

  const slice = state.output.slice(window.start, window.end);
  if (slice.length === 0) {
    lines.push(paint('  (no output yet — type a task or /help)', 'dim'));
  } else {
    for (const line of slice) lines.push(`  ${line}`);
  }
  return lines;
}

function executionBody(state: TuiState, width: number, height: number, now: number): string[] {
  const ex = state.execution;
  const phase = ex.active ? paint('● RUNNING', 'bold', 'yellow') : paint(`● ${ex.phase.toUpperCase()}`, 'bold', phaseTone(ex));
  const elapsedText = paint(formatElapsed(elapsed(ex, now)), 'dim');
  const lines: string[] = [
    truncateVisible(`${phase}  ${ex.label || paint('(no command)', 'dim')}   ${elapsedText}`, width),
    truncateVisible(
      `${paint('agent', 'dim')} ${ex.agent ?? '—'}  ${paint('phase', 'dim')} ${phaseText(ex)}${
        ex.lastLine ? `  ${paint('last', 'dim')} ${truncateVisible(ex.lastLine, Math.max(8, width - 40))}` : ''
      }`,
      width,
    ),
    '',
  ];

  const window = computeScrollWindow(state.output.length, Math.max(1, height - 4), state.mainScroll);
  lines.push(
    `${paint('LIVE OUTPUT', 'bold', 'cyan')} ${paint(
      `${window.start}-${window.end}/${state.output.length}${
        window.offset > 0 ? ` (scrolled ${window.offset})` : ''
      }`,
      'dim',
    )}`,
  );
  const slice = state.output.slice(window.start, window.end);
  if (slice.length === 0) lines.push(paint('  (waiting for command output…)', 'dim'));
  else for (const line of slice) lines.push(`  ${line}`);
  return lines;
}

function approvalBody(state: TuiState, width: number, height: number): string[] {
  const a = state.approval;
  if (!a.pending) {
    return [
      paint('NO PENDING APPROVAL', 'bold', 'yellow'),
      '',
      paint('Run a task with autoApply=false to stage an action for review.', 'dim'),
    ].slice(0, height);
  }
  const lines = [
    paint('ACTION NEEDS APPROVAL', 'bold', 'brightYellow'),
    '',
    `  ${paint('agent', 'dim')}   ${a.agentId ?? '—'}`,
    `  ${paint('tool', 'dim')}    ${a.tool ?? '—'}`,
    `  ${paint('action', 'dim')}  ${truncateVisible(a.summary ?? '', Math.max(8, width - 12))}`,
    '',
  ];
  for (const line of wrapPlain(a.reason ?? '', Math.max(8, width - 4))) lines.push(`  ${line}`);
  lines.push('');
  lines.push(
    `${paint('y', 'bold', 'brightCyan')} apply now    ${paint('n', 'bold', 'brightGreen')} keep pending (/apply)`,
  );
  return lines;
}

function logsBody(state: TuiState, width: number, height: number): string[] {
  const lines: string[] = [];
  const errorBudget = state.errors.length > 0 ? Math.min(3, state.errors.length, Math.max(1, height - 3)) : 0;
  if (errorBudget > 0) {
    lines.push(paint('TEMP ERROR FILES', 'bold', 'brightRed'));
    for (const ref of state.errors.slice(-errorBudget)) {
      lines.push(`  ${paint('•', 'brightRed')} ${truncateVisible(ref.path, Math.max(8, width - 4))}`);
    }
    lines.push('');
  }

  const logSpace = Math.max(1, height - lines.length - 1);
  const total = state.logs.length;
  const window = computeScrollWindow(total, logSpace, state.logScroll);
  lines.push(
    `${paint('LOG', 'bold', 'cyan')} ${paint(
      `${window.start}-${window.end}/${total}${window.offset > 0 ? ` (scrolled ${window.offset})` : ''}`,
      'dim',
    )}`,
  );
  if (total === 0) {
    lines.push(paint('  (no log entries yet)', 'dim'));
  } else {
    for (const entry of state.logs.slice(window.start, window.end)) {
      lines.push(logLine(entry, width));
    }
  }
  return lines;
}

function menuBody(state: TuiState, width: number, height: number): string[] {
  const descriptions: Record<ViewId, string> = {
    main: 'chat + output',
    execution: 'tool / command runner',
    approval: 'pending human gate',
    logs: 'scrollable log + temp errors',
    menu: 'shortcuts',
    config: 'edit config.json',
  };
  const lines: string[] = [paint('PAGES', 'bold', 'cyan'), ''];
  VIEW_ORDER.forEach((view, index) => {
    const selected = index === state.menuIndex;
    const marker = selected ? paint('▸', 'bold', 'brightCyan') : ' ';
    const label = selected ? paint(VIEW_TITLES[view], 'bold', 'brightCyan') : paint(VIEW_TITLES[view], 'dim');
    lines.push(
      truncateVisible(
        `  ${marker} ${paint(String(index + 1), 'dim')} ${label.padEnd(12)} ${paint(descriptions[view], 'dim')}`,
        width,
      ),
    );
  });
  lines.push('');
  lines.push(paint('↑↓ move · Enter open · 1-6 jump · Esc close', 'dim'));
  return lines.slice(0, height);
}

function configBody(state: TuiState, width: number, height: number): string[] {
  const lines: string[] = [];
  const section = state.configSection ?? 'providers';

  const sectionLabels: Record<string, { label: string; tone: 'brightMagenta' | 'brightCyan' | 'brightYellow' }> = {
    providers: { label: 'PROVIDERS', tone: 'brightMagenta' },
    agents: { label: 'AGENTS', tone: 'brightCyan' },
    runtime: { label: 'RUNTIME', tone: 'brightYellow' },
  };
  const sec = (sectionLabels[section as keyof typeof sectionLabels] ?? sectionLabels.providers)!;

  // Section header
  const header = paint(`┤ ${sec.label} ├`, 'bold', sec.tone);
  lines.push(header + ' '.repeat(Math.max(0, width - visibleLength(header))));
  lines.push(
    `  ${paint('◀▶', 'dim')} section  ${paint('↑↓', 'dim')} move  ${paint('Enter', 'dim')} edit  ${paint('s', 'dim')} save  ${paint('q/Esc', 'dim')} back`,
  );
  lines.push('');

  const items = state.configLines;
  const total = items.length;
  const visible = Math.max(1, height - 5);
  const start = Math.max(0, Math.min(state.configIndex, Math.max(0, total - 1)));
  const displayStart = Math.max(0, Math.min(start, Math.max(0, total - visible)));

  for (let i = displayStart; i < Math.min(total, displayStart + visible); i += 1) {
    const selected = i === state.configIndex;
    const marker = selected ? paint('▸', 'bold', 'brightCyan') : paint(' ', 'dim');
    const raw = items[i] ?? '';

    // Section separators
    if (raw.startsWith('---')) {
      lines.push(paint(`  ${raw}`, 'dim'));
      continue;
    }
    // Tips
    if (raw.startsWith('Tip:')) {
      lines.push(paint(`  ${raw}`, 'dim', 'italic'));
      continue;
    }
    // Empty lines
    if (raw.trim().length === 0) {
      lines.push('');
      continue;
    }

    // Parse "KEY = VALUE"
    const eq = raw.indexOf(' = ');
    let keyPart = raw;
    let valuePart = '';
    if (eq > 0) {
      keyPart = raw.slice(0, eq);
      valuePart = raw.slice(eq + 3);
    }

    const keyCol = 4;
    const valStart = Math.min(keyCol + 26, width - 10);
    const keyText = truncateVisible(keyPart, Math.max(8, valStart - keyCol - 2));
    const valText = truncateVisible(valuePart, Math.max(8, width - valStart - 2));

    let line: string;
    if (selected) {
      // Selected: highlight whole row with bright cyan
      const paddedKey = keyText.padEnd(Math.max(8, valStart - keyCol - 2));
      const paddedVal = valText.padEnd(Math.max(8, width - valStart - 2));
      line = `  ${paddedKey} ${paddedVal}`;
      line = truncateVisible(line, width - 2);
      lines.push(paint(`  ${marker} ${line}`, 'bold', 'brightCyan'));
    } else {
      // Unselected: key in section tone, value in gray
      const paddedKey = keyText.padEnd(Math.max(8, valStart - keyCol - 2));
      lines.push(
        `  ${marker} ${paint(paddedKey, sec.tone)} ${paint(valText, 'gray')}`,
      );
    }
  }

  // Fill remaining rows
  while (lines.length < height - 1) lines.push('');

  // Footer hint
  const hint = state.configEditing
    ? 'Enter save · Esc cancel'
    : 'Enter edit';
  lines.push(
    paint(
      `  ${hint}   ${paint('s', 'dim')} save config   ${paint('r', 'dim')} reload   ${paint('q/Esc', 'dim')} back`,
      'dim',
    ),
  );
  return lines.slice(0, height);
}

/* -------------------------------------------------------------------------- */
/* Status / input / hints                                                     */
/* -------------------------------------------------------------------------- */

function renderStatusBar(state: TuiState, width: number, now: number): string {
  const bits: string[] = [];
  if (state.provider.provider) {
    const agent = state.provider.agent ? `/${state.provider.agent}` : '';
    bits.push(paint(`${state.provider.provider}${agent}`, 'cyan'));
  }
  if (state.provider.model) bits.push(paint(state.provider.model, 'dim'));
  if (state.provider.mode) bits.push(paint(state.provider.mode, 'dim'));
  if (state.provider.tokens !== undefined) bits.push(paint(`${formatTokens(state.provider.tokens)} tok`, 'cyan'));

  const ex = state.execution;
  if (ex.active) bits.push(paint(`running ${formatElapsed(elapsed(ex, now))}`, 'yellow'));
  else bits.push(paint(`view ${state.view}`, 'dim'));
  bits.push(paint(`${state.output.length} out · ${state.logs.length} log`, 'dim'));

  const lastError = state.errors[state.errors.length - 1];
  if (lastError && state.view !== 'logs') {
    bits.push(paint(`! ${state.errors.length} err · ${lastError.path}`, 'brightRed'));
  }
  return truncateVisible(bits.join(paint('  ·  ', 'dim')), width);
}

/** Most rows the slash-command list may occupy. */
const MAX_POPUP_ROWS = 8;

/**
 * The slash-command list is open while the live input starts with `/`.
 * `ignoreDismissed` lets Tab still complete after Esc closed the list.
 */
export function activeSlashMenu(state: TuiState, ignoreDismissed = false): SlashMenu | null {
  if (!inputIsLive(state) || state.configEditing) return null;
  if (state.input.popupOff && !ignoreDismissed) return null;
  return slashMenu(state.input.value);
}

export function clampSlashIndex(state: TuiState, menu: SlashMenu): number {
  return Math.max(0, Math.min(state.input.suggestIndex ?? 0, menu.items.length - 1));
}

function renderSlashPopup(menu: SlashMenu, index: number, width: number, rows: number): string[] {
  if (rows <= 0) return [];
  const total = menu.items.length;
  const first = Math.min(Math.max(0, index - rows + 1), Math.max(0, total - rows));
  const labelWidth = Math.min(26, Math.max(...menu.items.map((item) => item.label.length))) + 2;

  const lines: string[] = [];
  for (let i = first; i < first + rows && i < total; i += 1) {
    const item = menu.items[i];
    if (!item) continue;
    const label = truncateVisible(item.label, labelWidth - 1).padEnd(labelWidth);
    const row =
      i === index
        ? paint(`  ▸ ${label}${item.description}`, 'bold', 'brightCyan')
        : `    ${paint(label, 'cyan')}${paint(item.description, 'dim')}`;
    lines.push(truncateVisible(row, width));
  }
  return lines;
}

/** Most rows the input bar may occupy while a draft spans several lines. */
const MAX_INPUT_ROWS = 6;

function inputRowCount(state: TuiState, height: number): number {
  if (!inputIsLive(state)) return 1;
  const logical = state.input.value.split('\n').length;
  // Leave at least header + 1 content row + status + hints.
  return Math.max(1, Math.min(logical, MAX_INPUT_ROWS, height - 5));
}

function renderInput(
  state: TuiState,
  width: number,
  rows: number,
  ghost = '',
): { lines: string[]; cursorRow: number; cursorCol: number } {
  const promptText = state.input.label || 'you › ';
  const prompt = paint(promptText, 'bold', 'magenta');
  const promptWidth = visibleLength(prompt);

  // CONFIG view is idle (no caret, no typing) unless a field is being edited.
  if (!inputIsLive(state)) {
    const status = state.execution.active
      ? paint('running — Ctrl+C to abort', 'dim')
      : paint('(idle)', 'dim');
    return { lines: [truncateVisible(`${prompt}${status}`, width)], cursorRow: 0, cursorCol: promptWidth };
  }

  const available = Math.max(4, width - promptWidth - 1);
  const value = state.input.value;
  const cursor = Math.max(0, Math.min(state.input.cursor, value.length));
  const logical = value.split('\n');

  // Locate the cursor as (line, column) inside the logical lines.
  let remaining = cursor;
  let cursorLine = 0;
  for (; cursorLine < logical.length - 1; cursorLine += 1) {
    const length = logical[cursorLine]?.length ?? 0;
    if (remaining <= length) break;
    remaining -= length + 1;
  }
  const cursorColumn = remaining;

  // Horizontal scroll follows the cursor; vertical window always contains it.
  const start = cursorColumn > available - 1 ? cursorColumn - (available - 1) : 0;
  const prefix = start > 0 ? paint('…', 'dim') : '';
  const first = Math.min(Math.max(0, cursorLine - rows + 1), Math.max(0, logical.length - rows));

  const lines: string[] = [];
  for (let i = 0; i < rows; i += 1) {
    const text = logical[first + i] ?? '';
    const visible = text.slice(start, start + available);
    const lead = i === 0 && first === 0 ? prompt : ' '.repeat(promptWidth);
    const clue = ghost && first + i === cursorLine ? paint(ghost, 'gray') : '';
    lines.push(truncateVisible(`${lead}${prefix}${visible}${clue}`, width));
  }

  return {
    lines,
    cursorRow: cursorLine - first,
    cursorCol: promptWidth + visibleLength(prefix) + (cursorColumn - start),
  };
}

function renderHints(state: TuiState, slashOpen = false): string {
  if (state.view === 'menu') {
    return paint('↑↓ move · Enter open · 1-6 jump · Esc close', 'dim');
  }
  if (slashOpen) {
    return paint('Tab complete · ↑↓ select · Enter accept/run · Esc close list', 'dim');
  }
  if (state.input.suggestions.length > 0) {
    return paint(state.input.suggestions.join('   '), 'cyan');
  }
  if (state.execution.active) {
    return paint('Ctrl+C abort · PgUp/PgDn scroll · /logs for full output', 'dim');
  }
  return paint('Enter send · Shift+Enter newline · Tab complete · PgUp/PgDn scroll · Ctrl+G menu · /help', 'dim');
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function phaseText(ex: TuiState['execution']): string {
  switch (ex.phase) {
    case 'running':
      return paint('running', 'yellow');
    case 'done':
      return paint('done', 'brightGreen');
    case 'failed':
      return paint('failed', 'brightRed');
    case 'timeout':
      return paint('timeout', 'yellow');
    default:
      return paint('idle', 'dim');
  }
}

function phaseTone(ex: TuiState['execution']): 'brightGreen' | 'brightRed' | 'yellow' {
  if (ex.phase === 'done') return 'brightGreen';
  if (ex.phase === 'failed') return 'brightRed';
  return 'yellow';
}

function elapsed(ex: TuiState['execution'], now: number): number {
  return ex.active ? Math.max(0, now - ex.startedAt) : ex.elapsedMs;
}

export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1_000);
  return `${minutes}m${String(seconds).padStart(2, '0')}s`;
}

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens < 1_000) return String(Math.round(tokens));
  if (tokens < 1_000_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}m`;
}

function logLine(entry: LogEntry, width: number): string {
  const time = new Date(entry.at).toISOString().slice(11, 19);
  const badge =
    entry.level === 'error'
      ? paint('ERR', 'bold', 'brightRed')
      : entry.level === 'warn'
        ? paint('WRN', 'bold', 'yellow')
        : entry.level === 'success'
          ? paint('OK ', 'bold', 'brightGreen')
          : entry.level === 'debug'
            ? paint('DBG', 'dim')
            : paint('INF', 'dim', 'cyan');
  const source = paint(`[${entry.source}]`, 'dim');
  return truncateVisible(`${paint(time, 'dim')} ${badge} ${source} ${entry.text}`, width);
}

function wrapPlain(text: string, width: number): string[] {
  const clean = stripAnsi(text).trim();
  if (clean.length === 0) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line.length === 0) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function fitBody(lines: string[], height: number, width: number): string[] {
  const out = lines.slice(0, height);
  while (out.length < height) out.push('');
  return out.map((line) => fitLine(line, width));
}

function fitLine(line: string, width: number): string {
  if (visibleLength(line) > width) return truncateVisible(line, width);
  return line;
}