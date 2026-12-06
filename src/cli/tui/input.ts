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
 * Minimal, dependency-free line editor for the TUI input bar.
 *
 * Using our own editor (instead of readline) is what makes a true full-screen
 * viewport possible: the app can repaint the whole screen at any time, including
 * while the user is typing, because the buffer and cursor live in our state.
 */

export type KeyToken =
  | { type: 'text'; text: string }
  | { type: 'enter' }
  | { type: 'newline' }
  | { type: 'tab' }
  | { type: 'shift-tab' }
  | { type: 'backspace' }
  | { type: 'delete' }
  | { type: 'left' }
  | { type: 'right' }
  | { type: 'up' }
  | { type: 'down' }
  | { type: 'home' }
  | { type: 'end' }
  | { type: 'pageup' }
  | { type: 'pagedown' }
  | { type: 'esc' }
  | { type: 'ctrl-c' }
  | { type: 'ctrl-d' }
  | { type: 'ctrl-g' }
  | { type: 'unknown'; raw: string };

const SEQUENCES: Array<[string, KeyToken]> = [
  // Alt+Enter: works in virtually every terminal (ESC followed by CR/LF).
  ['\x1b\r', { type: 'newline' }],
  ['\x1b\n', { type: 'newline' }],
  ['\x1b[Z', { type: 'shift-tab' }],
  ['\x1b[A', { type: 'up' }],
  ['\x1b[B', { type: 'down' }],
  ['\x1b[C', { type: 'right' }],
  ['\x1b[D', { type: 'left' }],
  ['\x1bOA', { type: 'up' }],
  ['\x1bOB', { type: 'down' }],
  ['\x1bOC', { type: 'right' }],
  ['\x1bOD', { type: 'left' }],
  ['\x1b[H', { type: 'home' }],
  ['\x1b[F', { type: 'end' }],
  ['\x1bOH', { type: 'home' }],
  ['\x1bOF', { type: 'end' }],
  ['\x1b[1~', { type: 'home' }],
  ['\x1b[4~', { type: 'end' }],
  ['\x1b[3~', { type: 'delete' }],
  ['\x1b[5~', { type: 'pageup' }],
  ['\x1b[6~', { type: 'pagedown' }],
];

/**
 * Decode a key reported with modifiers by the kitty keyboard protocol
 * (`CSI code ; mods u`) or xterm modifyOtherKeys (`CSI 27 ; mods ; code ~`).
 * This is how Shift+Enter becomes distinguishable from plain Enter.
 */
function decodeModified(code: number, mods: number): KeyToken | null {
  const m = Math.max(0, mods - 1) & 0x0f; // shift=1 alt=2 ctrl=4 super=8 (lock bits dropped)
  const ctrl = (m & 4) !== 0;
  if (code === 13) return m !== 0 ? { type: 'newline' } : { type: 'enter' };
  if (code === 27 && m === 0) return { type: 'esc' };
  if (code === 9) return m & 1 ? { type: 'shift-tab' } : { type: 'tab' };
  if (code === 127 || code === 8) return { type: 'backspace' };
  if (ctrl) {
    switch (code) {
      case 99: return { type: 'ctrl-c' };
      case 100: return { type: 'ctrl-d' };
      case 103: return { type: 'ctrl-g' };
      case 97: return { type: 'home' };
      case 101: return { type: 'end' };
      case 106: return { type: 'newline' };
      default: return null;
    }
  }
  return null;
}

const CSI_U = /^\x1b\[(\d+)(?:;(\d+))?(?::\d+)*u/u;
const CSI_MOK = /^\x1b\[27;(\d+);(\d+)~/u;

/** Split one raw terminal chunk into logical key presses. */
export function decodeKeys(chunk: string): KeyToken[] {
  const tokens: KeyToken[] = [];
  // Bracketed paste markers carry no editing meaning for a single-line input.
  const input = chunk.replace(/\x1b\[200~/gu, '').replace(/\x1b\[201~/gu, '');
  let index = 0;

  while (index < input.length) {
    const char = input[index] ?? '';

    if (char === '\x1b') {
      const rest = input.slice(index);

      const csiU = CSI_U.exec(rest);
      const mok = csiU ? null : CSI_MOK.exec(rest);
      if (csiU || mok) {
        const hit = (csiU ?? mok)!;
        const token = csiU
          ? decodeModified(Number(csiU[1]), Number(csiU[2] ?? 1))
          : decodeModified(Number(mok![2]), Number(mok![1]));
        tokens.push(token ?? { type: 'unknown', raw: hit[0] });
        index += hit[0].length;
        continue;
      }

      let matched = false;
      for (const [sequence, token] of SEQUENCES) {
        if (rest.startsWith(sequence)) {
          tokens.push(token);
          index += sequence.length;
          matched = true;
          break;
        }
      }
      if (matched) continue;

      // Consume an unrecognised CSI/SS3 sequence rather than leaking "[A" into
      // the input buffer.
      const next = input[index + 1];
      if (next === '[' || next === 'O') {
        let end = index + 2;
        while (end < input.length && !/[@-~]/u.test(input[end] ?? '')) end += 1;
        tokens.push({ type: 'unknown', raw: input.slice(index, Math.min(input.length, end + 1)) });
        index = Math.min(input.length, end + 1);
        continue;
      }

      tokens.push({ type: 'esc' });
      index += 1;
      continue;
    }

    if (char === '\n') {
      tokens.push({ type: 'newline' });
      index += 1;
      continue;
    }
    if (char === '\r') {
      tokens.push({ type: 'enter' });
      index += 1;
      continue;
    }
    if (char === '\t') {
      tokens.push({ type: 'tab' });
      index += 1;
      continue;
    }
    if (char === '\x7f' || char === '\b') {
      tokens.push({ type: 'backspace' });
      index += 1;
      continue;
    }
    if (char === '\x03') {
      tokens.push({ type: 'ctrl-c' });
      index += 1;
      continue;
    }
    if (char === '\x04') {
      tokens.push({ type: 'ctrl-d' });
      index += 1;
      continue;
    }
    if (char === '\x07') {
      tokens.push({ type: 'ctrl-g' });
      index += 1;
      continue;
    }
    if (char === '\x01') {
      tokens.push({ type: 'home' });
      index += 1;
      continue;
    }
    if (char === '\x05') {
      tokens.push({ type: 'end' });
      index += 1;
      continue;
    }
    if (char < ' ') {
      tokens.push({ type: 'unknown', raw: char });
      index += 1;
      continue;
    }

    // Collect a run of printable characters (keeps UTF-8 code points intact
    // once the raw chunk has been decoded to a string).
    let end = index + 1;
    while (end < input.length) {
      const next = input[end] ?? '';
      if (next === '\x1b' || next < ' ') break;
      end += 1;
    }
    tokens.push({ type: 'text', text: input.slice(index, end) });
    index = end;
  }

  return tokens;
}

const HISTORY_LIMIT = 200;

/** Mutable single-line buffer with cursor, history, and simple edits. */
export class InputLine {
  value = '';
  cursor = 0;
  private history: string[] = [];
  private historyIndex = 0;
  private draft = '';

  get entries(): readonly string[] {
    return this.history;
  }

  reset(value = ''): void {
    this.value = value;
    this.cursor = value.length;
    this.historyIndex = this.history.length;
    this.draft = '';
  }

  setValue(value: string): void {
    this.value = value;
    this.cursor = value.length;
  }

  insert(text: string): void {
    this.value = `${this.value.slice(0, this.cursor)}${text}${this.value.slice(this.cursor)}`;
    this.cursor += text.length;
  }

  backspace(): void {
    if (this.cursor === 0) return;
    this.value = `${this.value.slice(0, this.cursor - 1)}${this.value.slice(this.cursor)}`;
    this.cursor -= 1;
  }

  deleteForward(): void {
    if (this.cursor >= this.value.length) return;
    this.value = `${this.value.slice(0, this.cursor)}${this.value.slice(this.cursor + 1)}`;
  }

  left(): void {
    this.cursor = Math.max(0, this.cursor - 1);
  }

  right(): void {
    this.cursor = Math.min(this.value.length, this.cursor + 1);
  }

  /** Start of the line (not of the whole buffer) containing `at`. */
  private lineStart(at = this.cursor): number {
    return at <= 0 ? 0 : this.value.lastIndexOf('\n', at - 1) + 1;
  }

  /** End of the line containing `at`. */
  private lineEnd(at = this.cursor): number {
    const index = this.value.indexOf('\n', at);
    return index === -1 ? this.value.length : index;
  }

  home(): void {
    this.cursor = this.lineStart();
  }

  end(): void {
    this.cursor = this.lineEnd();
  }

  insertNewline(): void {
    this.insert('\n');
  }

  /** Move to the previous line; false when already on the first line. */
  moveUp(): boolean {
    const start = this.lineStart();
    if (start === 0) return false;
    const column = this.cursor - start;
    const prevEnd = start - 1;
    this.cursor = Math.min(this.lineStart(prevEnd) + column, prevEnd);
    return true;
  }

  /** Move to the next line; false when already on the last line. */
  moveDown(): boolean {
    const end = this.lineEnd();
    if (end >= this.value.length) return false;
    const column = this.cursor - this.lineStart();
    const nextStart = end + 1;
    this.cursor = Math.min(nextStart + column, this.lineEnd(nextStart));
    return true;
  }

  /** Replace the whole value with a completion, cursor at the end. */
  complete(value: string): void {
    this.setValue(value);
    this.historyIndex = this.history.length;
  }

  historyUp(): void {
    if (this.history.length === 0) return;
    if (this.historyIndex === this.history.length) this.draft = this.value;
    if (this.historyIndex > 0) this.historyIndex -= 1;
    this.value = this.history[this.historyIndex] ?? this.value;
    this.cursor = this.value.length;
  }

  historyDown(): void {
    if (this.history.length === 0) return;
    if (this.historyIndex < this.history.length - 1) {
      this.historyIndex += 1;
      this.value = this.history[this.historyIndex] ?? this.value;
    } else {
      this.historyIndex = this.history.length;
      this.value = this.draft;
    }
    this.cursor = this.value.length;
  }

  /** Remember a submitted value (deduplicating consecutive repeats). */
  remember(value: string): void {
    const trimmed = value.trim();
    if (trimmed.length > 0 && this.history[this.history.length - 1] !== trimmed) {
      this.history.push(trimmed);
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
    }
    this.historyIndex = this.history.length;
    this.draft = '';
  }
}

/** Longest common prefix of a list of strings (used for multi-match Tab). */
export function commonPrefix(values: readonly string[]): string {
  if (values.length === 0) return '';
  let prefix = values[0] ?? '';
  for (const value of values.slice(1)) {
    let index = 0;
    while (index < prefix.length && index < value.length && prefix[index] === value[index]) index += 1;
    prefix = prefix.slice(0, index);
    if (prefix.length === 0) break;
  }
  return prefix;
}