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
 * Terminal writer that owns a full-screen viewport.
 *
 * On a TTY it switches to the alternate screen buffer and repaints every row at
 * an absolute position each frame, so nothing ever stacks or scrolls. The cursor
 * is placed on the input bar (or hidden while the agent is working).
 *
 * When TTY output is unavailable (`enabled: false`), it degrades to plain
 * appended snapshots so piped/CI runs stay readable and deterministic.
 */

import type { CursorPosition, Frame } from './layout.js';

export interface ScreenOptions {
  out: (text: string) => void;
  enabled: boolean;
}

export class ViewportScreen {
  private readonly out: (text: string) => void;
  private readonly enabled: boolean;
  private started = false;

  constructor(options: ScreenOptions) {
    this.out = options.out;
    this.enabled = options.enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Enter the alternate screen and clear it. */
  begin(): void {
    if (!this.enabled || this.started) return;
    this.started = true;
    // 1049 = save screen + alt buffer, 25l = hide cursor, 2J/H = clear + home.
    // Also ask for modified keys (modifyOtherKeys level 1 + kitty "disambiguate")
    // so Shift+Enter arrives as its own sequence instead of a plain Enter.
    this.out('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H\x1b[>4;1m\x1b[>1u');
  }

  /** Paint a full frame in place. Accepts a bare line array for convenience. */
  render(frame: Frame | string[]): void {
    const lines = Array.isArray(frame) ? frame : frame.lines;
    const cursor: CursorPosition | undefined = Array.isArray(frame) ? undefined : frame.cursor;

    if (!this.enabled) {
      this.renderOnce(lines);
      return;
    }
    if (!this.started) this.begin();

    // Hide the cursor while drawing to avoid it racing across the screen, then
    // place it on the input row. Each row is moved to absolutely and cleared.
    let buffer = '\x1b[?25l';
    for (let row = 0; row < lines.length; row += 1) {
      buffer += `\x1b[${row + 1};1H\x1b[2K${lines[row] ?? ''}`;
    }
    // Clear anything below the frame (e.g. after a terminal resize).
    buffer += '\x1b[0J';
    if (cursor) {
      buffer += `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`;
    }
    this.out(buffer);
  }

  /** Append a frame without taking over the screen (non-TTY fallback). */
  renderOnce(lines: string[]): void {
    this.out(`${lines.join('\n')}\n`);
  }

  /** Leave the alternate screen and restore the user's terminal. */
  end(): void {
    if (!this.enabled || !this.started) return;
    this.started = false;
    this.out('\x1b[<u\x1b[>4;0m\x1b[0J\x1b[?25h\x1b[?1049l');
  }

  /** Compatibility shim: nothing to reset now that frames are absolute. */
  reset(): void {
    /* no-op */
  }
}