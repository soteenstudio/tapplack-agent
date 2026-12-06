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
 * Keyboard-to-action mapping for the TUI.
 *
 * Pure so it can be exercised by the selftest without a terminal. Supports the
 * same actions exposed as slash commands (`/view`, `/logs`, `/menu`, `/next`).
 */

import { VIEW_ORDER, type ViewId } from './state.js';

export type TuiAction =
  | { type: 'set-view'; view: ViewId }
  | { type: 'cycle'; delta: number }
  | { type: 'scroll'; delta: number }
  | { type: 'menu-move'; delta: number }
  | { type: 'menu-select' }
  | { type: 'close' }
  | { type: 'none' };

export interface KeyContext {
  view: ViewId;
  menuIndex: number;
}

export const KEY_HINTS = 'Tab/1-6 switch · ↑↓ scroll · Enter select · q close';

export function resolveKey(input: string, context: KeyContext): TuiAction {
  if (input === '\t') return { type: 'cycle', delta: 1 };
  if (input === '\x1b[Z') return { type: 'cycle', delta: -1 };
  if (input === '\x1b' || input === 'q' || input === '\x03') return { type: 'close' };

  if (input === '\x1b[A' || input === 'k') {
    return context.view === 'menu'
      ? { type: 'menu-move', delta: -1 }
      : { type: 'scroll', delta: 1 };
  }
  if (input === '\x1b[B' || input === 'j') {
    return context.view === 'menu'
      ? { type: 'menu-move', delta: 1 }
      : { type: 'scroll', delta: -1 };
  }
  if (input === '\x1b[5~') return { type: 'scroll', delta: 20 };
  if (input === '\x1b[6~') return { type: 'scroll', delta: -20 };

  if (input === '\r' || input === '\n') {
    return context.view === 'menu' ? { type: 'menu-select' } : { type: 'none' };
  }

  if (/^[1-6]$/u.test(input)) {
    const view = VIEW_ORDER[Number(input) - 1];
    return view ? { type: 'set-view', view } : { type: 'none' };
  }

  return { type: 'none' };
}