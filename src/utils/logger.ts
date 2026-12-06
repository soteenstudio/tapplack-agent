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
 * Zero-dependency logger with colored terminal badges and plain-text sinks.
 *
 * The terminal stream gets colors when supported; the mirror sinks always get
 * ANSI-free lines so run files stay clean and searchable.
 */

import { levelBadge, paint, roleBadge, roleStyle } from '../ui/theme.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';
type ActiveLevel = Exclude<LogLevel, 'silent'> | 'success';

const LEVEL_WEIGHT: Record<Exclude<LogLevel, 'silent'> | 'success', number> = {
  debug: 10,
  info: 20,
  success: 20,
  warn: 30,
  error: 40,
};

const PLAIN_TAG: Record<ActiveLevel, string> = {
  debug: 'DBG',
  info: 'INF',
  warn: 'WRN',
  error: 'ERR',
  success: 'OK',
};

const KNOWN_ROLES = new Set([
  'assistant',
  'ceo',
  'researcher',
  'cto',
  'senior_engineer',
  'qa_reviewer',
  'orchestrator',
  'company',
  'tapplack',
]);

export type LogSink = (line: string) => void;

/**
 * Shared terminal switch. When the TUI owns the viewport it turns the direct
 * terminal stream off, so log lines flow only through sinks (into the
 * viewport) instead of scrolling over it. Children share the same object.
 */
export interface LoggerControl {
  terminal: boolean;
}

export class Logger {
  private level: LogLevel;
  private readonly scope: string;
  private sinks: LogSink[];
  private readonly control: LoggerControl;

  constructor(
    scope = 'tapplack',
    level: LogLevel = 'info',
    sinks: LogSink[] = [],
    control: LoggerControl = { terminal: true },
  ) {
    this.scope = scope;
    this.level = level;
    this.sinks = sinks;
    this.control = control;
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  /** Enable/disable writing log lines straight to stdout/stderr. */
  setTerminalOutput(enabled: boolean): void {
    this.control.terminal = enabled;
  }

  child(scope: string): Logger {
    return new Logger(`${this.scope}:${scope}`, this.level, this.sinks, this.control);
  }

  addSink(sink: LogSink): void {
    this.sinks.push(sink);
  }

  debug(message: string, meta?: unknown): void {
    this.write('debug', message, meta);
  }

  info(message: string, meta?: unknown): void {
    this.write('info', message, meta);
  }

  success(message: string, meta?: unknown): void {
    this.write('success', message, meta);
  }

  warn(message: string, meta?: unknown): void {
    this.write('warn', message, meta);
  }

  error(message: string, meta?: unknown): void {
    this.write('error', message, meta);
  }

  private write(level: ActiveLevel, message: string, meta?: unknown): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.level === 'silent' ? 'error' : this.level]) return;
    if (this.level === 'silent') return;

    const time = new Date().toISOString().slice(11, 19);
    const serialized = meta === undefined ? '' : safeStringify(meta);
    const metaText = serialized.length > 0 ? ` ${serialized}` : '';
    const plainLine = `${time} ${PLAIN_TAG[level]} [${this.scope}] ${message}${metaText}`;

    const scopeName = this.scope.split(':').pop() ?? this.scope;
    const scopeBadge = KNOWN_ROLES.has(scopeName)
      ? roleBadge(scopeName)
      : paint(`[${roleStyle(scopeName).label}]`, 'dim', 'gray');
    const coloredMessage =
      level === 'warn'
        ? paint(message, 'yellow')
        : level === 'error'
          ? paint(message, 'brightRed')
          : level === 'success'
            ? paint(message, 'brightGreen')
            : message;
    const coloredMeta = serialized.length > 0 ? ` ${paint(serialized, 'dim')}` : '';
    const coloredLine = `${paint(time, 'dim')} ${levelBadge(level)} ${scopeBadge} ${coloredMessage}${coloredMeta}`;

    const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    if (this.control.terminal) stream.write(`${coloredLine}\n`);
    for (const sink of this.sinks) sink(plainLine);
  }
}

function safeStringify(value: unknown): string {
  try {
    const seen = new WeakSet<object>();
    const serialized = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'object' && item !== null) {
        if (seen.has(item)) return '[circular]';
        seen.add(item);
      }
      if (item instanceof Error) return { name: item.name, message: item.message };
      return item;
    });
    return serialized === undefined ? '' : serialized;
  } catch {
    return String(value);
  }
}

export const rootLogger = new Logger('tapplack', 'info');
