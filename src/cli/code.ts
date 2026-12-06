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
 * Terminal code and diff renderers.
 *
 * Agents produce two kinds of "code" output: file writes (shown live as a
 * unified diff) and fenced code blocks in the final report. Both render with a
 * stable line-number gutter and diff markers. Styling degrades to plain text in
 * non-TTY output via the shared theme helpers.
 */

import type { FileChange, FileChangeEvent } from '../types.js';
import type { Tone } from '../ui/theme.js';
import { contentWidth, dot, paint, roleBadge, truncateVisible } from '../ui/theme.js';

type DiffKind = 'equal' | 'add' | 'remove';

interface DiffLine {
  kind: DiffKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

const MAX_DIFF_LINES = 90;
const MAX_NEW_FILE_LINES = 60;
const MAX_CODE_LINES = 140;
const CONTEXT_LINES = 3;
const MAX_LCS_CELLS = 1_500_000;

export interface DiffRenderOptions {
  role?: string;
  maxLines?: number;
  width?: number;
}

/** Render one live file change as a compact unified diff. */
export function renderFileChange(event: FileChangeEvent): string {
  return renderDiff(event.change, { role: event.role });
}

export function renderDiff(change: FileChange, options: DiffRenderOptions = {}): string {
  const width = options.width ?? defaultWidth();
  const maxLines = options.maxLines ?? MAX_DIFF_LINES;
  const before = splitLines(change.before ?? '');
  const after = splitLines(change.after);
  const ops = computeDiff(before, after);
  const added = ops.filter((op) => op.kind === 'add').length;
  const removed = ops.filter((op) => op.kind === 'remove').length;
  const isNew = change.before === null;

  const badge = options.role ? `${roleBadge(options.role)} ` : '';
  const action = isNew ? 'create' : 'update';
  const header =
    `${badge}${paint(action, 'bold', isNew ? 'brightGreen' : 'brightCyan')} ` +
    `${paint(change.path, 'bold')} ${paint(`+${added}`, 'brightGreen')} ${paint(
      `-${removed}`,
      'brightRed',
    )}`;

  const out: string[] = [header];
  if (added === 0 && removed === 0) {
    out.push(paint('  no line changes', 'dim'));
    return out.join('\n');
  }

  const body = isNew
    ? renderAddedFile(after, Math.min(maxLines, MAX_NEW_FILE_LINES), width)
    : renderHunks(ops, maxLines, width);

  out.push(...body);
  return out.join('\n');
}

/** Render a fenced code block from the final report with a line gutter. */
export function renderCodeBlock(
  lines: string[],
  language: string,
  options: { width?: number; startLine?: number } = {},
): string[] {
  const width = options.width ?? defaultWidth();
  const start = options.startLine ?? 1;
  const lang = (language.trim().split(/\s+/)[0] ?? '').toLowerCase();
  const out: string[] = [];

  const label =
    lang.length > 0
      ? `${paint(lang, 'bold', 'brightCyan')} ${paint(`${dot()} ${lines.length} lines`, 'dim')}`
      : paint(`code ${dot()} ${lines.length} lines`, 'dim');
  out.push(`  ${label}`);

  const isDiff =
    lang === 'diff' ||
    lang === 'patch' ||
    lines.some((line) => /^(?:@@|\+\+\+|---) /.test(line));

  const limit = Math.min(lines.length, MAX_CODE_LINES);
  for (let index = 0; index < limit; index += 1) {
    const text = expandTabs(lines[index] ?? '');
    if (isDiff) {
      out.push(renderFenceDiffLine(text, width));
      continue;
    }
    const number = String(start + index).padStart(4);
    const code = truncateVisible(text, Math.max(12, width - 8));
    out.push(`  ${paint(`${number} `, 'dim')}${paint(code, 'white')}`);
  }

  if (lines.length > limit) {
    out.push(`  ${paint(`… ${lines.length - limit} more lines (full report on disk)`, 'dim')}`);
  }
  return out;
}

function renderAddedFile(lines: string[], maxLines: number, width: number): string[] {
  const out: string[] = [];
  const count = Math.min(lines.length, maxLines);
  for (let index = 0; index < count; index += 1) {
    out.push(
      renderDiffLine(
        { kind: 'add', text: lines[index] ?? '', oldLine: null, newLine: index + 1 },
        width,
      ),
    );
  }
  if (lines.length > count) {
    out.push(paint(`  … ${lines.length - count} more lines (full file on disk)`, 'dim'));
  }
  return out;
}

function renderHunks(ops: DiffLine[], maxLines: number, width: number): string[] {
  const changed = ops
    .map((op, index) => (op.kind === 'equal' ? -1 : index))
    .filter((index) => index >= 0);
  if (changed.length === 0) return [paint('  no line changes', 'dim')];

  const ranges: Array<[number, number]> = [];
  for (const index of changed) {
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(ops.length - 1, index + CONTEXT_LINES);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const out: string[] = [];
  let rendered = 0;
  for (const [start, end] of ranges) {
    if (rendered >= maxLines) break;
    const slice = ops.slice(start, end + 1);
    out.push(renderHunkHeader(slice));
    rendered += 1;

    for (const line of slice) {
      if (rendered >= maxLines) {
        out.push(paint('  … diff truncated; full file on disk', 'dim'));
        return out;
      }
      out.push(renderDiffLine(line, width));
      rendered += 1;
    }
  }
  return out;
}

function renderHunkHeader(lines: DiffLine[]): string {
  const firstOld = lines.find((line) => line.oldLine !== null)?.oldLine ?? 1;
  const firstNew = lines.find((line) => line.newLine !== null)?.newLine ?? 1;
  const oldCount = lines.filter((line) => line.kind !== 'add').length;
  const newCount = lines.filter((line) => line.kind !== 'remove').length;
  return paint(`  @@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`, 'dim', 'cyan');
}

function renderDiffLine(line: DiffLine, width: number): string {
  const oldNo = line.oldLine === null ? '    ' : String(line.oldLine).padStart(4);
  const newNo = line.newLine === null ? '    ' : String(line.newLine).padStart(4);
  const sign = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ';
  const tone: Tone =
    line.kind === 'add' ? 'brightGreen' : line.kind === 'remove' ? 'brightRed' : 'dim';
  const gutter = paint(`  ${oldNo} ${newNo} `, 'dim');
  const code = truncateVisible(expandTabs(line.text), Math.max(12, width - 14));
  return `${gutter}${paint(sign, tone)} ${paint(code, tone)}`;
}

function renderFenceDiffLine(text: string, width: number): string {
  const available = Math.max(12, width - 4);
  if (text.startsWith('@@')) {
    return `  ${paint(truncateVisible(text, available), 'dim', 'cyan')}`;
  }
  if (text.startsWith('+++') || text.startsWith('---')) {
    return `  ${paint(truncateVisible(text, available), 'bold', 'dim')}`;
  }
  if (text.startsWith('+')) {
    return `  ${paint('+', 'brightGreen')} ${paint(
      truncateVisible(text.slice(1), available),
      'brightGreen',
    )}`;
  }
  if (text.startsWith('-')) {
    return `  ${paint('-', 'brightRed')} ${paint(
      truncateVisible(text.slice(1), available),
      'brightRed',
    )}`;
  }
  return `  ${paint(' ', 'dim')} ${paint(truncateVisible(text, available), 'dim')}`;
}

/** One-line, human-friendly description of a pending tool action. */
export function summarizeAction(tool: string, args: Record<string, unknown>): string {
  if (tool === 'write_file') {
    const path = typeof args['path'] === 'string' ? args['path'] : '(missing path)';
    const content = typeof args['content'] === 'string' ? args['content'] : '';
    const lineCount =
      content.length === 0 ? 0 : content.replace(/\r\n/g, '\n').split('\n').length;
    return `${paint('write_file', 'bold')} ${paint(path, 'bold')} ${paint(
      `${lineCount} lines ${dot()} ${content.length} bytes`,
      'dim',
    )}`;
  }
  if (tool === 'run_command') {
    const command = typeof args['command'] === 'string' ? args['command'] : '(missing command)';
    const argv = Array.isArray(args['args']) ? args['args'].map((arg) => String(arg)) : [];
    return paint(`$ ${[command, ...argv].join(' ')}`, 'bold');
  }

  const json = compactJson(args);
  return `${paint(tool, 'bold')}${json.length > 0 ? ` ${paint(json, 'dim')}` : ''}`;
}

/** Line-level LCS diff with common prefix/suffix trimming. */
function computeDiff(before: string[], after: string[]): DiffLine[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }

  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const ops: DiffLine[] = [];
  for (let index = 0; index < start; index += 1) {
    ops.push({
      kind: 'equal',
      text: before[index] ?? '',
      oldLine: index + 1,
      newLine: index + 1,
    });
  }

  const midBefore = before.slice(start, endBefore);
  const midAfter = after.slice(start, endAfter);
  const middle =
    midBefore.length * midAfter.length <= MAX_LCS_CELLS
      ? lcsDiff(midBefore, midAfter, start)
      : coarseDiff(midBefore, midAfter, start);
  ops.push(...middle);

  for (let index = 0; index < before.length - endBefore; index += 1) {
    ops.push({
      kind: 'equal',
      text: before[endBefore + index] ?? '',
      oldLine: endBefore + index + 1,
      newLine: endAfter + index + 1,
    });
  }

  return ops;
}

function lcsDiff(before: string[], after: string[], offset: number): DiffLine[] {
  const rows = before.length;
  const cols = after.length;
  const stride = cols + 1;
  const table = new Uint32Array((rows + 1) * stride);

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      const index = row * stride + col;
      table[index] =
        before[row] === after[col]
          ? (table[(row + 1) * stride + col + 1] ?? 0) + 1
          : Math.max(table[(row + 1) * stride + col] ?? 0, table[row * stride + col + 1] ?? 0);
    }
  }

  const out: DiffLine[] = [];
  let row = 0;
  let col = 0;
  while (row < rows && col < cols) {
    if (before[row] === after[col]) {
      out.push({
        kind: 'equal',
        text: before[row] ?? '',
        oldLine: offset + row + 1,
        newLine: offset + col + 1,
      });
      row += 1;
      col += 1;
      continue;
    }

    const skipBefore = table[(row + 1) * stride + col] ?? 0;
    const skipAfter = table[row * stride + col + 1] ?? 0;
    if (skipBefore >= skipAfter) {
      out.push({
        kind: 'remove',
        text: before[row] ?? '',
        oldLine: offset + row + 1,
        newLine: null,
      });
      row += 1;
    } else {
      out.push({
        kind: 'add',
        text: after[col] ?? '',
        oldLine: null,
        newLine: offset + col + 1,
      });
      col += 1;
    }
  }

  while (row < rows) {
    out.push({
      kind: 'remove',
      text: before[row] ?? '',
      oldLine: offset + row + 1,
      newLine: null,
    });
    row += 1;
  }
  while (col < cols) {
    out.push({
      kind: 'add',
      text: after[col] ?? '',
      oldLine: null,
      newLine: offset + col + 1,
    });
    col += 1;
  }

  return out;
}

function coarseDiff(before: string[], after: string[], offset: number): DiffLine[] {
  const out: DiffLine[] = [];
  for (let index = 0; index < before.length; index += 1) {
    out.push({
      kind: 'remove',
      text: before[index] ?? '',
      oldLine: offset + index + 1,
      newLine: null,
    });
  }
  for (let index = 0; index < after.length; index += 1) {
    out.push({
      kind: 'add',
      text: after[index] ?? '',
      oldLine: null,
      newLine: offset + index + 1,
    });
  }
  return out;
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function expandTabs(text: string): string {
  return text.replace(/\t/g, '  ');
}

function defaultWidth(): number {
  return Math.max(30, contentWidth(96) - 8);
}

function compactJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return '';
    return text.length > 160 ? `${text.slice(0, 157)}...` : text;
  } catch {
    return '';
  }
}
