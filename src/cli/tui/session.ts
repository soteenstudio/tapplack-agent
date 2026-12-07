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
 * High-level TUI session: owns the view store, the full-screen writer, the
 * custom input bar, the execution heartbeat, and the logger bridge.
 *
 * Unlike the first iteration, the session always owns the screen while active
 * (including while idle/waiting for input). Every update repaints the same
 * fixed viewport, so banners and command output never accumulate downwards.
 */

import { execSync } from 'node:child_process';
import type { Logger } from '../../utils/logger.js';
import {
  ViewStore,
  VIEW_ORDER,
  type ApprovalState,
  type ExecPhase,
  type ExecutionState,
  type ProviderState,
  type TuiLogLevel,
  type ViewId,
} from './state.js';
import { CHROME_ROWS, activeSlashMenu, clampSlashIndex, renderFrame, type Frame } from './layout.js';
import { ViewportScreen } from './screen.js';
import { Throttler } from './throttle.js';
import { InputLine, decodeKeys, type KeyToken } from './input.js';
import type { SlashSuggestion } from '../slash.js';
import {
  loadTapplackConfig,
  saveTapplackConfig,
  maskSecret,
} from '../../config/tapplack.config.js';

export interface TuiSessionOptions {
  enabled?: boolean;
  intervalMs?: number;
  maxLogs?: number;
  maxOutput?: number;
  autoView?: boolean;
  out?: (text: string) => void;
  columns?: () => number;
  rows?: () => number;
  now?: () => number;
}

export class TuiSession {
  readonly store: ViewStore;
  private readonly screen: ViewportScreen;
  private readonly throttler: Throttler;
  private readonly out: (text: string) => void;
  private readonly clock: () => number;
  private readonly columns: () => number;
  private readonly rows: () => number;
  private readonly enabledFlag: boolean;

  private readonly inputLine = new InputLine();
  private logger: Logger | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private pendingRead: ((value: string) => void) | null = null;
  private inputLabel = 'you › ';
  private suggestions: string[] = [];

  private menuMode = false;
  private menuPreviousView: ViewId = 'main';
  private menuResolve: (() => void) | null = null;

  private dataHandler: ((chunk: Buffer) => void) | null = null;
  private resizeHandler: (() => void) | null = null;
  private exitHandler: (() => void) | null = null;
  private abortHandler: (() => void) | null = null;
  private previousRaw = false;
  /** True when we own echo suppression (only relevant on TTY/Unix). */
  private echoDisabled = false;

  constructor(options: TuiSessionOptions = {}) {
    this.out = options.out ?? ((text) => process.stdout.write(text));
    this.clock = options.now ?? (() => Date.now());
    this.columns = options.columns ?? (() => process.stdout.columns ?? 80);
    this.rows = options.rows ?? (() => process.stdout.rows ?? 24);
    this.enabledFlag =
      options.enabled ??
      (Boolean(process.stdout.isTTY) &&
        process.env['TAPPLACK_NO_TUI'] !== '1' &&
        process.env['TERM'] !== 'dumb');

    this.store = new ViewStore({
      maxLogs: options.maxLogs,
      maxOutput: options.maxOutput,
      autoView: options.autoView,
      now: this.clock,
    });
    this.screen = new ViewportScreen({
      out: this.out,
      enabled: this.enabledFlag,
    });
    this.throttler = new Throttler(() => this.renderNow(), options.intervalMs ?? 80);
  }

  get enabled(): boolean {
    return this.enabledFlag;
  }

  /** True while a command/task is executing. */
  get isActive(): boolean {
    return this.store.state.execution.active;
  }

  /* ---------------------------------------------------------------------- */
  /* Lifecycle                                                              */
  /* ---------------------------------------------------------------------- */

  /** Take ownership of the terminal (alt screen + raw keys). Idempotent. */
  start(): void {
    if (!this.enabledFlag || this.started) return;
    this.started = true;
    this.screen.begin();
    this.logger?.setTerminalOutput(false);

    this.resizeHandler = (): void => this.renderNow();
    process.stdout.on('resize', this.resizeHandler);

    this.exitHandler = (): void => this.restoreTerminal();
    process.on('exit', this.exitHandler);

    this.dataHandler = (chunk: Buffer): void => this.handleData(chunk.toString('utf8'));
    process.stdin.on('data', this.dataHandler);
    this.previousRaw = Boolean(process.stdin.isRaw);
    try {
      process.stdin.setRawMode(true);
    } catch {
      /* not a TTY after all */
    }
    process.stdin.resume();
    this.disableEcho();
    this.renderNow();
  }

  dispose(): void {
    this.stopHeartbeat();
    this.resolveRead('');
    this.finishMenu(true);
    this.throttler.cancel();

    if (this.dataHandler) {
      process.stdin.off('data', this.dataHandler);
      this.dataHandler = null;
      // Stop the input stream so Node.js does not keep waiting on a TTY stdin
      // after the TUI gives up the terminal.
      try {
        process.stdin.pause();
      } catch {
        /* best effort */
      }
    }
    if (this.resizeHandler) {
      process.stdout.off('resize', this.resizeHandler);
      this.resizeHandler = null;
    }
    if (this.exitHandler) {
      process.off('exit', this.exitHandler);
      this.exitHandler = null;
    }
    this.restoreTerminal();
    this.restoreEcho();
    this.logger?.setTerminalOutput(true);
    this.started = false;
  }

  private restoreTerminal(): void {
    try {
      process.stdin.setRawMode(this.previousRaw);
    } catch {
      /* not a TTY */
    }
    this.screen.end();
  }

  /** Suppress terminal echo so typed characters are not shown twice (once by the
   *  terminal, once by our in-place viewport repaint). Best-effort: Unix via
   *  `stty`, silent no-op elsewhere. */
  private disableEcho(): void {
    if (this.echoDisabled) return;
    try {
      execSync('stty -echo < /dev/tty', { stdio: 'ignore' });
      this.echoDisabled = true;
    } catch {
      /* echo may not be controllable (Windows, non-TTY, no stty, etc.) */
    }
  }

  /** Restore terminal echo after the TUI gives up the terminal. */
  private restoreEcho(): void {
    if (!this.echoDisabled) return;
    try {
      execSync('stty echo < /dev/tty', { stdio: 'ignore' });
      this.echoDisabled = false;
    } catch {
      /* best effort */
    }
  }

  /** Bridge a Logger into the log ring and keep its direct stream muted. */
  attachLogger(logger: Logger): void {
    if (this.logger === logger) return;
    this.logger = logger;
    logger.addSink((line) => this.captureLogLine(line));
    if (this.enabledFlag) logger.setTerminalOutput(false);
  }

  /* ---------------------------------------------------------------------- */
  /* Output capture                                                         */
  /* ---------------------------------------------------------------------- */

  /** Capture user-facing output for MAIN/EXECUTION and the log inspector. */
  capture(text: string, level: TuiLogLevel = 'info', source = 'cli'): void {
    this.store.pushOutput(text);
    this.store.pushLog(level, source, text);
    this.schedule();
  }

  /** Capture a plain logger line into the log inspector only. */
  captureLogLine(line: string): void {
    const match = /^\d{2}:\d{2}:\d{2}\s+(DBG|INF|WRN|ERR|OK)\s+\[([^\]]+)\]\s?(.*)$/u.exec(line);
    if (!match) {
      this.store.pushLog('info', 'log', line);
      this.schedule();
      return;
    }
    const tag = match[1];
    const level: TuiLogLevel =
      tag === 'DBG' ? 'debug' : tag === 'WRN' ? 'warn' : tag === 'ERR' ? 'error' : tag === 'OK' ? 'success' : 'info';
    this.store.pushLog(level, match[2] ?? 'log', match[3] ?? '');
    this.schedule();
  }

  setProvider(patch: Partial<ProviderState>): void {
    this.store.setProvider(patch);
    this.schedule();
  }

  /* ---------------------------------------------------------------------- */
  /* Execution / approval / views                                           */
  /* ---------------------------------------------------------------------- */

  updateExecution(patch: Partial<ExecutionState>): void {
    this.store.updateExecution(patch);
    this.schedule();
  }

  beginExecution(label: string, agent?: string): void {
    this.store.beginExecution(label, agent);
    this.store.setPrompting(false);
    this.logger?.setTerminalOutput(false);
    this.startHeartbeat();
    this.renderNow();
  }

  endExecution(phase: ExecPhase, elapsedMs?: number): void {
    this.stopHeartbeat();
    this.store.endExecution(phase, elapsedMs);
    this.store.setView('main');
    this.renderNow();
  }

  addErrorLog(path: string, summary: string, command?: string): void {
    const ref = this.store.addError(path, summary, command);
    this.store.pushLog('error', ref.summary || 'error', `[ERROR LOG SAVED TO: ${path}] ${ref.summary}`);
    this.schedule();
  }

  openApproval(info: Omit<ApprovalState, 'pending'>): void {
    this.store.openApproval(info);
    this.schedule();
  }

  resolveApproval(): void {
    this.store.resolveApproval();
    this.schedule();
  }

  setView(view: ViewId): void {
    // Always reset input/prompting state when switching views so there's no
    // typing residue or stray caret when entering MAIN or any other view.
    // Config editing state is started separately by startConfigEdit(), not here.
    this.store.setConfigEditing(false);
    this.store.setPrompting(false);
    this.store.setInput({ label: this.inputLabel, value: '', cursor: 0, suggestions: [] });
    this.inputLine.reset();

    this.store.setView(view);
    if (view === 'config') this.loadConfig();
    if (this.enabledFlag) this.renderNow();
    else this.viewOnce();
  }

  cycleView(delta = 1): ViewId {
    // Leaving a tab must not carry typing residue or a half-finished config
    // edit into the next one.
    this.store.setConfigEditing(false);
    this.clearInput();
    const view = this.store.cycleView(delta);
    if (view === 'config') this.loadConfig();
    if (this.enabledFlag) this.renderNow();
    else this.viewOnce();
    return view;
  }

  /** Empty the input buffer and its mirror in the store (prompting is untouched). */
  private clearInput(): void {
    this.inputLine.reset();
    this.suggestions = [];
    this.store.setInput({
      label: this.inputLabel,
      value: '',
      cursor: 0,
      suggestions: [],
      suggestIndex: 0,
      popupOff: false,
    });
  }

  /** Abort a config field edit; the REPL prompt stays alive if one is pending. */
  private cancelConfigEdit(): void {
    this.store.setConfigEditing(false);
    this.store.setPrompting(this.pendingRead !== null);
    this.clearInput();
    this.renderNow();
  }

  scrollLogs(delta: number): void {
    this.store.scrollLogs(delta);
    this.renderNow();
  }

  scrollMain(delta: number): void {
    this.store.scrollMain(delta);
    this.renderNow();
  }

  /** Render the current view once (in place on a TTY, appended otherwise). */
  viewOnce(): void {
    const frame = this.buildFrame();
    if (this.enabledFlag) this.screen.render(frame);
    else this.screen.renderOnce(frame.lines);
  }

  menuSelect(): ViewId {
    return VIEW_ORDER[this.store.state.menuIndex] ?? 'main';
  }

  /** Allow the app to abort a running task on Ctrl+C (raw mode swallows SIGINT). */
  setAbortHandler(handler: (() => void) | null): void {
    this.abortHandler = handler;
  }

  /* ---------------------------------------------------------------------- */
  /* Prompt                                                                 */
  /* ---------------------------------------------------------------------- */

  /** Show the input bar and resolve with the next submitted line. */
  readLine(label: string): Promise<string> {
    if (!this.enabledFlag) return Promise.resolve('');
    if (!this.started) this.start();
    this.resolveRead('');
    this.inputLabel = label;
    this.inputLine.reset();
    this.suggestions = [];
    this.store.setPrompting(true);
    this.syncInput();
    this.renderNow();
    return new Promise<string>((resolve) => {
      this.pendingRead = resolve;
    });
  }

  /** Stop accepting input while the agent runs; the frame keeps repainting. */
  pauseInput(): void {
    this.store.setPrompting(false);
    this.suggestions = [];
    this.syncInput();
    this.renderNow();
  }

  /** Re-enable the input bar; the next `readLine` owns the label/buffer. */
  resumeInput(): void {
    /* the following readLine() sets prompting again */
  }

  /** Modal page picker used by `/menu` and Ctrl+G. */
  async menu(): Promise<void> {
    if (!this.enabledFlag) {
      this.setView('menu');
      return;
    }
    this.openMenu();
    await new Promise<void>((resolve) => {
      this.menuResolve = resolve;
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering                                                              */
  /* ---------------------------------------------------------------------- */

  private schedule(): void {
    if (!this.enabledFlag) return;
    this.throttler.schedule();
  }

  private renderNow(): void {
    if (!this.enabledFlag) return;
    const frame = this.buildFrame();
    this.screen.render(frame);
  }

  private buildFrame(): Frame {
    const { width, height } = this.size();
    return renderFrame(this.store.state, { width, height, now: this.clock() });
  }

  private size(): { width: number; height: number } {
    const columns = Math.max(20, this.columns() || 80);
    const rows = Math.max(6, this.rows() || 24);
    return { width: columns, height: rows };
  }

  private pageSize(): number {
    return Math.max(3, this.size().height - CHROME_ROWS);
  }

  /* ---------------------------------------------------------------------- */
  /* Input                                                                  */
  /* ---------------------------------------------------------------------- */

  private handleData(text: string): void {
    for (const key of decodeKeys(text)) this.handleKey(key);
  }

  private handleKey(key: KeyToken): void {
    if (this.menuMode) {
      this.handleMenuKey(key);
      return;
    }

    if (key.type === 'ctrl-c') {
      if (this.store.state.configEditing) {
        this.cancelConfigEdit();
        return;
      }
      if (this.store.state.execution.active) this.abortHandler?.();
      else if (this.store.state.prompting) {
        this.inputLine.reset();
        this.suggestions = [];
        this.syncInput();
        this.renderNow();
      }
      return;
    }

    if (key.type === 'ctrl-d') {
      if (this.store.state.prompting) this.submit('/exit');
      return;
    }

    if (key.type === 'ctrl-g') {
      if (this.store.state.prompting) this.openMenu();
      return;
    }

    // CONFIG view navigation. Gate on "not editing a field", NOT on "not
    // prompting": the REPL keeps a readLine pending while this tab is open, so
    // `prompting` is true here and would otherwise swallow every arrow key.
    if (this.store.state.view === 'config' && !this.store.state.configEditing) {
      if (key.type === 'tab' || key.type === 'shift-tab') {
        this.cycleView(key.type === 'tab' ? 1 : -1);
        return;
      }
      if (key.type === 'up') {
        this.store.moveConfigIndex(-1);
        this.renderNow();
        return;
      }
      if (key.type === 'down') {
        this.store.moveConfigIndex(1);
        this.renderNow();
        return;
      }
      if (key.type === 'left' || key.type === 'right') {
        const sections: ('providers' | 'agents' | 'runtime' | 'features')[] = [
          'providers',
          'agents',
          'runtime',
          'features',
        ];
        const curSection = this.store.state.configSection ?? 'providers';
        const cur = sections.indexOf(curSection);
        const next = sections[(cur + (key.type === 'right' ? 1 : -1) + sections.length) % sections.length]!;
        this.store.setConfigSection(next);
        this.loadConfig();
        this.renderNow();
        return;
      }
      if (key.type === 'enter') {
        this.startConfigEdit();
        return;
      }
      if (key.type === 'esc' || (key.type === 'text' && key.text === 'q')) {
        this.store.setView('main');
        this.clearInput();
        this.renderNow();
        return;
      }
      if (key.type === 'text' && key.text === 's') {
        this.saveConfig();
        return;
      }
      if (key.type === 'text' && key.text === 'r') {
        this.resetConfig();
        return;
      }
      return;
    }

    if (key.type === 'pageup') {
      this.scrollActive(this.pageSize());
      return;
    }
    if (key.type === 'pagedown') {
      this.scrollActive(-this.pageSize());
      return;
    }

    if (!this.store.state.prompting) return;

    switch (key.type) {
      case 'text':
        this.inputLine.insert(key.text);
        this.suggestions = [];
        break;
      case 'backspace':
        this.inputLine.backspace();
        this.suggestions = [];
        break;
      case 'delete':
        this.inputLine.deleteForward();
        this.suggestions = [];
        break;
      case 'left':
        this.inputLine.left();
        break;
      case 'right':
        this.inputLine.right();
        break;
      case 'home':
        this.inputLine.home();
        break;
      case 'end':
        this.inputLine.end();
        break;
      case 'newline':
        // Config fields are single-line values.
        if (this.store.state.configEditing) return;
        this.inputLine.insertNewline();
        this.suggestions = [];
        break;
      case 'up':
      case 'down': {
        if (this.store.state.configEditing) return;
        const delta = key.type === 'up' ? -1 : 1;
        // While the slash-command list is open the arrows move its highlight.
        const menu = activeSlashMenu(this.store.state);
        if (menu) {
          const count = menu.items.length;
          const next = (clampSlashIndex(this.store.state, menu) + delta + count) % count;
          this.store.setInput({ suggestIndex: next });
          this.renderNow();
          return;
        }
        // Inside a multi-line draft the arrows move between lines; history only
        // from the first / last line.
        if (delta < 0) {
          if (!this.inputLine.moveUp()) this.inputLine.historyUp();
        } else if (!this.inputLine.moveDown()) {
          this.inputLine.historyDown();
        }
        break;
      }
      case 'tab':
        this.complete();
        break;
      case 'shift-tab':
        this.cycleView(-1);
        return;
      case 'esc':
        if (this.store.state.configEditing) {
          this.cancelConfigEdit();
          return;
        }
        if (activeSlashMenu(this.store.state)) {
          this.store.setInput({ popupOff: true });
          this.renderNow();
          return;
        }
        this.suggestions = [];
        break;
      case 'enter': {
        // Half-typed command ("/he"): Enter accepts the highlighted row instead
        // of sending a broken command. A complete command still runs.
        const menu = activeSlashMenu(this.store.state);
        if (menu && menu.partial.length > 0) {
          const picked = menu.items[clampSlashIndex(this.store.state, menu)];
          if (picked && picked.value.toLowerCase() !== this.inputLine.value.trim().toLowerCase()) {
            this.acceptSlash(picked);
            return;
          }
        }
        this.submit();
        return;
      }
      default:
        return;
    }

    this.syncInput();
    this.renderNow();
  }

  private scrollActive(delta: number): void {
    if (this.store.state.view === 'logs') this.store.scrollLogs(delta);
    else if (this.store.state.view === 'main' || this.store.state.view === 'execution') {
      this.store.scrollMain(delta);
    }
    this.renderNow();
  }

  /** Tab: accept the highlighted slash-command row (even after Esc closed the list). */
  private complete(): void {
    const menu = activeSlashMenu(this.store.state, true);
    const picked = menu?.items[menu ? clampSlashIndex(this.store.state, menu) : 0];
    if (picked) {
      this.acceptSlash(picked);
      return;
    }
    this.suggestions = [];
    this.syncInput();
    this.renderNow();
  }

  private acceptSlash(item: SlashSuggestion): void {
    this.inputLine.complete(item.completion);
    this.suggestions = [];
    this.syncInput();
    this.renderNow();
  }

  private submit(value?: string): void {
    // Config editor: save the edited field instead of the normal REPL flow.
    if (this.store.state.configEditing && this.store.state.configEditKey) {
      const submitted = this.inputLine.value;
      this.saveConfigField(this.store.state.configEditKey, submitted);
      this.cancelConfigEdit();
      return;
    }

    if (value !== undefined) this.inputLine.setValue(value);
    const submitted = this.inputLine.value;
    this.inputLine.remember(submitted);
    this.inputLine.setValue('');
    this.store.setPrompting(false);
    this.store.setInput({ label: this.inputLabel, value: '', cursor: 0, suggestions: [] });
    const resolve = this.pendingRead;
    this.pendingRead = null;
    this.renderNow();
    resolve?.(submitted);
  }

  private resolveRead(value: string): void {
    const resolve = this.pendingRead;
    this.pendingRead = null;
    if (resolve) resolve(value);
  }

  private syncInput(): void {
    const editKey = this.store.state.configEditing ? this.store.state.configEditKey : undefined;
    const changed = this.store.state.input.value !== this.inputLine.value;
    this.store.setInput({
      label: editKey ? `${editKey} › ` : this.inputLabel,
      value: this.inputLine.value,
      cursor: this.inputLine.cursor,
      suggestions: this.suggestions,
      // Any text change re-opens the slash list and highlights its first row.
      ...(changed ? { suggestIndex: 0, popupOff: false } : {}),
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Config editor                                                          */
  /* ---------------------------------------------------------------------- */

  /** Build display lines for the given config section, covering every field. */
  private buildConfigLines(): string[] {
    try {
      const loaded = loadTapplackConfig({ fresh: true });
      const cfg = loaded.config;
      const section = this.store.state.configSection ?? "providers";
      const lines: string[] = [];

      const push = (line: string): void => { lines.push(line); };
      const kv = (key: string, value: string): string => key + " = " + value;

      if (section === "providers") {
        push(kv("MODE", cfg.mode));
        push(kv("SINGLE AGENT", cfg.singleAgent));
        push(kv("FINAL AGENT", cfg.finalAgent ?? "(none)"));
        push(kv("WORKFLOW ORDER", cfg.workflowOrder.join(", ")));
        push(kv("DEFAULT PROVIDER", cfg.defaultProvider));
        push("");
        push("--- PROVIDERS ---");
        for (const [id, p] of Object.entries(cfg.providers)) {
          push(kv(id + ".model", p.model ?? "(default)"));
          push(kv(id + ".baseUrl", p.baseUrl ?? "(default)"));
          push(kv(id + ".apiKey", maskSecret(p.apiKey)));
        }
        push("");
        push("Tip: edit provider model/baseUrl/apiKey.");
      } else if (section === "agents") {
        push(kv("MODE", cfg.mode));
        push(kv("SINGLE AGENT", cfg.singleAgent));
        push(kv("FINAL AGENT", cfg.finalAgent ?? "(none)"));
        push("");
        push("--- AGENTS ---");
        for (const [id, a] of Object.entries(cfg.agents)) {
          push(kv(id + ".title", a.title ?? "(default)"));
          push(kv(id + ".provider", a.provider ?? "(default)"));
          push(kv(id + ".model", a.model ?? "(default)"));
          push(kv(id + ".autoApply", String(a.autoApply)));
          push(kv(id + ".skillMode", a.skillMode ?? "off"));
        }
        push("");
        push("Tip: edit agent provider/model/autoApply/skillMode.");
      } else if (section === "features") {
        const f = cfg.features;
        push("--- FEATURES: LEARNING ---");
        push(kv("features.learning.enabled", String(f.learning.enabled)));
        push(kv("features.learning.maxEntries", String(f.learning.maxEntries)));
        push(kv("features.learning.maxAgeDays", String(f.learning.maxAgeDays)));
        push(kv("features.learning.contextChars", String(f.learning.contextChars)));
        push(kv("features.learning.path", f.learning.path ?? "(default)"));
        push("");
        push("--- FEATURES: SKILL CREATION ---");
        push(kv("features.skillCreation.enabled", String(f.skillCreation.enabled)));
        push(kv("features.skillCreation.verify", String(f.skillCreation.verify)));
        push(kv("features.skillCreation.dedupe", String(f.skillCreation.dedupe)));
        push("");
        push("--- FEATURES: DELEGATION ---");
        push(kv("features.delegation.enabled", String(f.delegation.enabled)));
        push(kv("features.delegation.maxDepth", String(f.delegation.maxDepth)));
        push(kv("features.delegation.maxCalls", String(f.delegation.maxCalls)));
        push(kv("features.delegation.skipSimple", String(f.delegation.skipSimple)));
        push("");
        push("--- FEATURES: INTERVENTION ---");
        push(kv("features.intervention.enabled", String(f.intervention.enabled)));
        push(kv("features.intervention.maxQuestions", String(f.intervention.maxQuestions)));
        push(kv("features.intervention.maxOptions", String(f.intervention.maxOptions)));
        push(kv("features.intervention.timeoutMs", String(f.intervention.timeoutMs)));
        push(kv("features.intervention.defaultAnswer", f.intervention.defaultAnswer));
        push("");
        push(kv("features.independentVerification", String(f.independentVerification)));
        push("");
        push("Tip: edit any FEATURES line; left/right switches section.");
      } else {
        // runtime + company
        push(kv("COMPANY.name", cfg.company.name));
        push(kv("COMPANY.tagline", cfg.company.tagline));
        push(kv("COMPANY.mission", cfg.company.mission));
        push("");
        push("--- RUNTIME ---");
        push(kv("MODE", cfg.mode));
        push(kv("SINGLE AGENT", cfg.singleAgent));
        push(kv("FINAL AGENT", cfg.finalAgent ?? "(none)"));
        push(kv("WORKFLOW ORDER", cfg.workflowOrder.join(", ")));
        push(kv("DEFAULT PROVIDER", cfg.defaultProvider));
        push(kv("WORKSPACE", cfg.runtime.workspaceDir));
        push(kv("RUNS DIR", cfg.runtime.runsDir));
        push(kv("LOG LEVEL", cfg.runtime.logLevel));
        push(kv("MAX TOOL ROUNDS", String(cfg.runtime.maxToolRounds)));
        push(kv("MAX AGENT CALLS", String(cfg.runtime.maxAgentCallsPerRun)));
        push(kv("REQUEST TIMEOUT MS", String(cfg.runtime.requestTimeoutMs)));
        push(kv("MAX TASK RETRIES", String(cfg.runtime.maxTaskRetries)));
        push(kv("ALLOW NETWORK TOOLS", String(cfg.runtime.allowNetworkTools)));
        push(kv("ERROR LOGS DIR", cfg.runtime.errorLogsDir || "(default)"));
        push("");
        push("SKILLS:");
        for (const [id, s] of Object.entries(cfg.skills)) {
          push(kv("skills." + id + ".enabled", String(s.enabled ?? true)));
          push(kv("skills." + id + ".path", s.path ?? "(inline)"));
        }
      }

      return lines;
    } catch {
      return ["(config not found — run `tapplack config init` first)"];
    }
  }

  /** Load config from disk and prepare display lines for the CONFIG view. */
  private loadConfig(): void {
    this.store.setConfigLines(this.buildConfigLines());
  }

  /** Start editing the currently selected config field. */
  private startConfigEdit(): void {
    const items = this.store.state.configLines;
    const idx = this.store.state.configIndex;
    const line = items[idx];
    if (!line) return;

    // Skip header/tip lines: only edit lines that look like "KEY = VALUE"
    if (line.startsWith("---") || line.startsWith("Tip:") || line.startsWith("  ") || line.trim().length === 0) return;
    if (!line.includes(" = ")) return;

    // Parse: "KEY = VALUE"
    const eq = line.indexOf(" = ");
    const key = line.slice(0, eq).trim();
    const currentValue = line.slice(eq + 3).trim();

    if (!key) return;

    this.store.setConfigEditing(true, key);
    this.inputLine.reset(currentValue);
    this.store.setPrompting(true);
    this.syncInput();
    this.renderNow();
  }

  /** Save a single edited config field back to the config object and disk. */
  private saveConfigField(key: string, value: string): void {
    try {
      const loaded = loadTapplackConfig({ fresh: true });
      const cfg = loaded.config;
      const section = this.store.state.configSection ?? "providers";

      if (section === "providers") {
        // Top-level keys: MODE, SINGLE AGENT, FINAL AGENT, WORKFLOW ORDER, DEFAULT PROVIDER
        // Provider keys: <providerId>.model | .baseUrl | .apiKey
        if (key === "MODE") cfg.mode = value === "multi" ? "multi" : "single";
        else if (key === "SINGLE AGENT") cfg.singleAgent = value;
        else if (key === "FINAL AGENT") cfg.finalAgent = value || null;
        else if (key === "WORKFLOW ORDER") cfg.workflowOrder = value.split(",").map((s) => s.trim()).filter(Boolean);
        else if (key === "DEFAULT PROVIDER") cfg.defaultProvider = value as any;
        else {
          const dot = key.indexOf(".");
          if (dot > 0) {
            const providerId = key.slice(0, dot);
            const field = key.slice(dot + 1);
            if (cfg.providers[providerId]) {
              const p = cfg.providers[providerId];
              if (field === "model") p.model = value || undefined;
              else if (field === "baseUrl") p.baseUrl = value || undefined;
              else if (field === "apiKey") p.apiKey = value || undefined;
            }
          }
        }
      } else if (section === "agents") {
        if (key === "MODE") cfg.mode = value === "multi" ? "multi" : "single";
        else if (key === "SINGLE AGENT") cfg.singleAgent = value;
        else if (key === "FINAL AGENT") cfg.finalAgent = value || null;
        else {
          const dot = key.indexOf(".");
          if (dot > 0) {
            const agentId = key.slice(0, dot);
            const field = key.slice(dot + 1);
            if (cfg.agents[agentId]) {
              const a = cfg.agents[agentId];
              if (field === "title") a.title = value || undefined;
              else if (field === "provider") a.provider = value as any;
              else if (field === "model") a.model = value || undefined;
              else if (field === "autoApply") a.autoApply = value === "true";
              else if (field === "skillMode") a.skillMode = value as any;
            }
          }
        }
      } else if (section === "features") {
        const f = cfg.features;
        const bool = (): boolean => value === "true";
        const num = (fallback: number): number => {
          const parsed = Number(value);
          return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : fallback;
        };

        if (key === "features.learning.enabled") f.learning.enabled = bool();
        else if (key === "features.learning.maxEntries") f.learning.maxEntries = Math.max(1, num(f.learning.maxEntries));
        else if (key === "features.learning.maxAgeDays") f.learning.maxAgeDays = Math.max(1, num(f.learning.maxAgeDays));
        else if (key === "features.learning.contextChars") f.learning.contextChars = num(f.learning.contextChars);
        else if (key === "features.learning.path") f.learning.path = !value || value === "(default)" ? undefined : value;
        else if (key === "features.skillCreation.enabled") f.skillCreation.enabled = bool();
        else if (key === "features.skillCreation.verify") f.skillCreation.verify = bool();
        else if (key === "features.skillCreation.dedupe") f.skillCreation.dedupe = bool();
        else if (key === "features.delegation.enabled") f.delegation.enabled = bool();
        else if (key === "features.delegation.maxDepth") f.delegation.maxDepth = Math.min(3, num(f.delegation.maxDepth));
        else if (key === "features.delegation.maxCalls") f.delegation.maxCalls = Math.max(1, num(f.delegation.maxCalls));
        else if (key === "features.delegation.skipSimple") f.delegation.skipSimple = bool();
        else if (key === "features.intervention.enabled") f.intervention.enabled = bool();
        else if (key === "features.intervention.maxQuestions") f.intervention.maxQuestions = num(f.intervention.maxQuestions);
        else if (key === "features.intervention.maxOptions") f.intervention.maxOptions = Math.max(2, Math.min(6, num(f.intervention.maxOptions)));
        else if (key === "features.intervention.timeoutMs") f.intervention.timeoutMs = num(f.intervention.timeoutMs);
        else if (key === "features.intervention.defaultAnswer") f.intervention.defaultAnswer = value;
        else if (key === "features.independentVerification") f.independentVerification = bool();
      } else {
        // runtime / company
        const dot = key.indexOf(".");
        if (dot > 0) {
          const prefix = key.slice(0, dot);
          const field = key.slice(dot + 1);
          if (prefix === "COMPANY") {
            if (field === "name") cfg.company.name = value;
            else if (field === "tagline") cfg.company.tagline = value;
            else if (field === "mission") cfg.company.mission = value;
          } else if (prefix === "skills") {
            const secondDot = field.indexOf(".");
            if (secondDot > 0) {
              const skillId = field.slice(0, secondDot);
              const skillField = field.slice(secondDot + 1);
              const s = cfg.skills[skillId];
              if (s) {
                if (skillField === "enabled") s.enabled = value === "true";
                else if (skillField === "path") s.path = value || undefined;
              }
            }
          } else {
            // runtime fields
            if (field === "MODE") cfg.mode = value === "multi" ? "multi" : "single";
            else if (field === "SINGLE AGENT") cfg.singleAgent = value;
            else if (field === "FINAL AGENT") cfg.finalAgent = value || null;
            else if (field === "WORKFLOW ORDER") cfg.workflowOrder = value.split(",").map((s) => s.trim()).filter(Boolean);
            else if (field === "DEFAULT PROVIDER") cfg.defaultProvider = value as any;
            else if (field === "WORKSPACE") cfg.runtime.workspaceDir = value;
            else if (field === "RUNS DIR") cfg.runtime.runsDir = value;
            else if (field === "LOG LEVEL") cfg.runtime.logLevel = value as any;
            else if (field === "MAX TOOL ROUNDS") cfg.runtime.maxToolRounds = Number(value) || 8;
            else if (field === "MAX AGENT CALLS") cfg.runtime.maxAgentCallsPerRun = Number(value) || 24;
            else if (field === "REQUEST TIMEOUT MS") cfg.runtime.requestTimeoutMs = Number(value) || 120000;
            else if (field === "MAX TASK RETRIES") cfg.runtime.maxTaskRetries = Number(value) || 3;
            else if (field === "ALLOW NETWORK TOOLS") cfg.runtime.allowNetworkTools = value === "true";
            else if (field === "ERROR LOGS DIR") cfg.runtime.errorLogsDir = value || "";
          }
        } else {
          // top-level runtime keys without dot prefix
          if (key === "MODE") cfg.mode = value === "multi" ? "multi" : "single";
          else if (key === "SINGLE AGENT") cfg.singleAgent = value;
          else if (key === "FINAL AGENT") cfg.finalAgent = value || null;
          else if (key === "WORKFLOW ORDER") cfg.workflowOrder = value.split(",").map((s) => s.trim()).filter(Boolean);
          else if (key === "DEFAULT PROVIDER") cfg.defaultProvider = value as any;
        }
      }

      saveTapplackConfig(cfg);
      this.loadConfig(); // refresh display
    } catch {
      /* save failed silently */
    }
  }

  /** Save the whole config to disk. */
  private saveConfig(): void {
    try {
      const loaded = loadTapplackConfig({ fresh: true });
      saveTapplackConfig(loaded.config);
      this.store.setConfigEditing(false);
      this.loadConfig();
    } catch {
      /* save failed silently */
    }
  }

  /** Reset config to defaults. */
  private resetConfig(): void {
    try {
      // Just reload to show current state
      this.loadConfig();
    } catch {
      /* reset failed silently */
    }
  }
  /* ---------------------------------------------------------------------- */
  /* Menu                                                                   */
  /* ---------------------------------------------------------------------- */

  private openMenu(): void {
    this.menuMode = true;
    this.menuPreviousView = this.store.state.view;
    this.store.setView('menu');
    this.store.setPrompting(false);
    this.renderNow();
  }

  private closeMenu(selected?: ViewId): void {
    this.menuMode = false;
    this.setView(selected ?? this.menuPreviousView);
    if (this.pendingRead) this.store.setPrompting(true);
    this.renderNow();
    const resolve = this.menuResolve;
    this.menuResolve = null;
    resolve?.();
  }

  /** Finish the menu without drawing (used by dispose). */
  private finishMenu(resolve: boolean): void {
    if (!this.menuMode) return;
    this.menuMode = false;
    if (resolve) this.menuResolve?.();
    this.menuResolve = null;
  }

  private handleMenuKey(key: KeyToken): void {
    switch (key.type) {
      case 'up':
        this.store.moveMenu(-1);
        this.renderNow();
        break;
      case 'down':
        this.store.moveMenu(1);
        this.renderNow();
        break;
      case 'enter':
        this.closeMenu(this.menuSelect());
        break;
      case 'esc':
      case 'ctrl-c':
        this.closeMenu();
        break;
      case 'shift-tab':
        this.store.cycleView(-1);
        this.renderNow();
        break;
      case 'tab':
        this.store.cycleView(1);
        this.renderNow();
        break;
      case 'text': {
        if (key.text === 'q') {
          this.closeMenu();
          break;
        }
        const digit = Number(key.text);
        const target = Number.isInteger(digit) ? VIEW_ORDER[digit - 1] : undefined;
        if (target) this.closeMenu(target);
        break;
      }
      default:
        break;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Heartbeat                                                              */
  /* ---------------------------------------------------------------------- */

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const handle = setInterval(() => {
      const ex = this.store.state.execution;
      if (!ex.active) return;
      this.store.updateExecution({ elapsedMs: Math.max(0, this.clock() - ex.startedAt) });
      this.schedule();
    }, 200);
    handle.unref();
    this.heartbeat = handle;
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }
}