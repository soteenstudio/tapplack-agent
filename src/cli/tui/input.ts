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

    if (char === '\r' || char === '\n') {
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

  home(): void {
    this.cursor = 0;
  }

  end(): void {
    this.cursor = this.value.length;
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
