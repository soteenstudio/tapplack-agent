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
 * Pure view-state model for the TUI.
 *
 * Kept free of terminal I/O so view transitions can be unit-tested without a
 * TTY. The renderer (`layout.ts`) and the terminal writer (`screen.ts`) read
 * this state; the REPL mutates it through the reducers below.
 */

import { stripAnsi } from '../../ui/theme.js';

/**
 * Log severity as shown in the TUI. Superset of the logger's `LogLevel` so the
 * UI can also flag successful actions.
 */
export type TuiLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'success';

export type ViewId = 'main' | 'execution' | 'approval' | 'logs' | 'menu' | 'config';
export type ExecPhase = 'idle' | 'running' | 'done' | 'failed' | 'timeout';

/** Canonical page order for Tab / number-key navigation. */
export const VIEW_ORDER: readonly ViewId[] = ['main', 'execution', 'approval', 'logs', 'config', 'menu'];

export const VIEW_TITLES: Record<ViewId, string> = {
  main: 'MAIN',
  execution: 'EXECUTION',
  approval: 'APPROVAL',
  logs: 'LOGS',
  menu: 'MENU',
  config: 'CONFIG',
};

export interface LogEntry {
  id: number;
  at: number;
  level: TuiLogLevel;
  source: string;
  text: string;
}

export interface ErrorRef {
  id: number;
  at: number;
  /** Absolute path to the temp error log. */
  path: string;
  /** Short one-line description (already ANSI-free). */
  summary: string;
  command?: string;
}

export interface ExecutionState {
  active: boolean;
  phase: ExecPhase;
  label: string;
  agent?: string;
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  lastLine: string;
}

export interface ApprovalState {
  pending: boolean;
  agentId?: string;
  tool?: string;
  summary?: string;
  reason?: string;
}

/** Compact provider/routing summary shown in the header and status bar. */
export interface ProviderState {
  mode?: string;
  agent?: string;
  provider?: string;
  model?: string;
  /** Tokens reported by the most recent finished run. */
  tokens?: number;
}

/** The single, always-visible input bar. */
export interface InputState {
  label: string;
  value: string;
  /** Cursor offset in UTF-16 code units, clamped to `value.length`. */
  cursor: number;
  suggestions: string[];
  /** Highlighted row of the slash-command list (reset whenever the text changes). */
  suggestIndex?: number;
  /** True after Esc closed the slash-command list; cleared on the next edit. */
  popupOff?: boolean;
}

export interface TuiState {
  view: ViewId;
  execution: ExecutionState;
  approval: ApprovalState;
  provider: ProviderState;
  input: InputState;
  /** True while the input bar is actively accepting keys. */
  prompting: boolean;
  /** User-facing output rendered in MAIN/EXECUTION (ANSI-free, bounded). */
  output: string[];
  logs: LogEntry[];
  errors: ErrorRef[];
  /** Lines scrolled up from the newest output line (0 = pinned to bottom). */
  mainScroll: number;
  /** Lines scrolled up from the newest log line (0 = pinned to bottom). */
  logScroll: number;
  menuIndex: number;
  notice?: string;
  /** When false, events do not move the active view automatically. */
  autoView: boolean;
  /** Config editor state (CONFIG view). */
  configSection: 'providers' | 'agents' | 'runtime' | 'features';
  configIndex: number;
  configEditing: boolean;
  configEditKey?: string;
  /** Display lines for the CONFIG view (populated by the session). */
  configLines: string[];
}

export interface ViewStoreOptions {
  maxLogs?: number;
  maxOutput?: number;
  autoView?: boolean;
  now?: () => number;
}

export class ViewStore {
  private nextId = 1;
  private readonly maxLogs: number;
  private readonly maxOutput: number;
  private readonly now: () => number;
  private stateValue: TuiState;

  constructor(options: ViewStoreOptions = {}) {
    this.maxLogs = Math.max(10, options.maxLogs ?? 600);
    this.maxOutput = Math.max(20, options.maxOutput ?? 2_000);
    this.now = options.now ?? (() => Date.now());
    const at = this.now();
    this.stateValue = {
      view: 'main',
      execution: {
        active: false,
        phase: 'idle',
        label: '',
        startedAt: at,
        elapsedMs: 0,
        lastLine: '',
      },
      approval: { pending: false },
      provider: {},
      input: { label: 'you › ', value: '', cursor: 0, suggestions: [] },
      prompting: false,
      output: [],
      logs: [],
      errors: [],
      mainScroll: 0,
      logScroll: 0,
      menuIndex: 0,
      autoView: options.autoView ?? true,
      configSection: 'providers',
      configIndex: 0,
      configEditing: false,
      configLines: [],
    };
  }

  get state(): TuiState {
    return this.stateValue;
  }

  /** Append user-facing output lines (boxes, answers, reports) for MAIN. */
  pushOutput(text: string): void {
    const clean = stripAnsi(text).replace(/\r/g, '');
    for (const raw of clean.split('\n')) {
      const line = raw.replace(/[ \t]+$/u, '');
      const last = this.stateValue.output[this.stateValue.output.length - 1];
      // Collapse runs of blank lines so boxes keep their spacing without
      // letting empty separators accumulate.
      if (line.length === 0 && (last === undefined || last.length === 0)) continue;
      this.stateValue.output.push(line);
    }
    while (this.stateValue.output[0]?.length === 0) this.stateValue.output.shift();
    if (this.stateValue.output.length > this.maxOutput) {
      this.stateValue.output.splice(0, this.stateValue.output.length - this.maxOutput);
    }
  }

  /** Append one or more log lines, trimming to the ring-buffer cap. */
  pushLog(level: TuiLogLevel, source: string, text: string): void {
    // Captured output may carry styling (boxes/diffs); the inspector re-styles
    // lines itself, so drop ANSI here to keep widths and colors predictable.
    const clean = stripAnsi(text).replace(/\r/g, '');
    for (const raw of clean.split('\n')) {
      const line = raw.replace(/[ \t]+$/u, '');
      if (line.trim().length === 0) continue;
      this.stateValue.logs.push({
        id: this.nextId++,
        at: this.now(),
        level,
        source,
        text: line,
      });
    }
    if (this.stateValue.logs.length > this.maxLogs) {
      this.stateValue.logs.splice(0, this.stateValue.logs.length - this.maxLogs);
    }
  }

  addError(path: string, summary: string, command?: string): ErrorRef {
    const ref: ErrorRef = {
      id: this.nextId++,
      at: this.now(),
      path,
      summary: summary.replace(/\s+/g, ' ').trim(),
      ...(command ? { command } : {}),
    };
    this.stateValue.errors.push(ref);
    // Keep the inspector list bounded too.
    if (this.stateValue.errors.length > 100) {
      this.stateValue.errors.splice(0, this.stateValue.errors.length - 100);
    }
    return ref;
  }

  setProvider(patch: Partial<ProviderState>): void {
    this.stateValue.provider = { ...this.stateValue.provider, ...patch };
  }

  setPrompting(prompting: boolean): void {
    this.stateValue.prompting = prompting;
  }

  setInput(patch: Partial<InputState>): void {
    this.stateValue.input = { ...this.stateValue.input, ...patch };
    const cursor = this.stateValue.input.cursor;
    const max = this.stateValue.input.value.length;
    this.stateValue.input.cursor = Math.max(0, Math.min(cursor, max));
  }

  beginExecution(label: string, agent?: string): void {
    const at = this.now();
    this.stateValue.execution = {
      active: true,
      phase: 'running',
      label: label.replace(/\s+/g, ' ').trim(),
      ...(agent ? { agent } : {}),
      startedAt: at,
      elapsedMs: 0,
      lastLine: '',
    };
    this.stateValue.mainScroll = 0;
    this.stateValue.logScroll = 0;
    if (this.stateValue.autoView) this.stateValue.view = 'execution';
  }

  updateExecution(patch: Partial<ExecutionState>): void {
    Object.assign(this.stateValue.execution, patch);
  }

  endExecution(phase: ExecPhase, elapsedMs?: number): void {
    const ex = this.stateValue.execution;
    const at = this.now();
    ex.active = false;
    ex.phase = phase;
    ex.endedAt = at;
    ex.elapsedMs = elapsedMs ?? Math.max(0, at - ex.startedAt);
  }

  openApproval(info: Omit<ApprovalState, 'pending'>): void {
    this.stateValue.approval = { pending: true, ...info };
    if (this.stateValue.autoView) this.stateValue.view = 'approval';
  }

  resolveApproval(): void {
    this.stateValue.approval = { pending: false };
    if (this.stateValue.view === 'approval') this.stateValue.view = 'main';
  }

  setView(view: ViewId): void {
    this.stateValue.view = view;
    this.stateValue.mainScroll = 0;
    this.stateValue.logScroll = 0;
  }

  cycleView(delta = 1): ViewId {
    const current = VIEW_ORDER.indexOf(this.stateValue.view);
    const size = VIEW_ORDER.length;
    const next = (((current < 0 ? 0 : current) + delta) % size + size) % size;
    const view = VIEW_ORDER[next] ?? 'main';
    this.setView(view);
    return view;
  }

  scrollMain(delta: number): void {
    this.stateValue.mainScroll = Math.max(0, this.stateValue.mainScroll + delta);
  }

  scrollLogs(delta: number): void {
    this.stateValue.logScroll = Math.max(0, this.stateValue.logScroll + delta);
  }

  moveMenu(delta: number): void {
    const size = VIEW_ORDER.length;
    const next = ((this.stateValue.menuIndex + delta) % size + size) % size;
    this.stateValue.menuIndex = next;
  }

  setMenuIndex(index: number): void {
    const size = VIEW_ORDER.length;
    this.stateValue.menuIndex = ((index % size) + size) % size;
  }

  setNotice(text?: string): void {
    if (text) this.stateValue.notice = text;
    else delete this.stateValue.notice;
  }

  setAutoView(enabled: boolean): void {
    this.stateValue.autoView = enabled;
  }

  /* -------------------------------------------------------------------------- */
  /* Config editor                                                              */
  /* -------------------------------------------------------------------------- */

  setConfigSection(section: 'providers' | 'agents' | 'runtime' | 'features'): void {
    this.stateValue.configSection = section;
    this.stateValue.configIndex = 0;
  }

  moveConfigIndex(delta: number): void {
    const size = this.configItemCount();
    const next = Math.max(0, Math.min(size - 1, this.stateValue.configIndex + delta));
    this.stateValue.configIndex = next;
  }

  configItemCount(): number {
    return Math.max(1, this.stateValue.configLines.length);
  }

  setConfigEditing(editing: boolean, key?: string): void {
    this.stateValue.configEditing = editing;
    this.stateValue.configEditKey = key;
  }

  setConfigLines(lines: string[]): void {
    this.stateValue.configLines = lines;
    this.stateValue.configIndex = Math.max(0, Math.min(this.stateValue.configIndex, lines.length - 1));
  }
}