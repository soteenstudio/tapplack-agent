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
 * Settings access layer.
 *
 * Resolution order for every key:
 *   1. process environment (optional, wins when explicitly set)
 *   2. `~/.tapplack/config.json` (`$TAPPLACK_CONFIG` may point elsewhere)
 *   3. the caller's fallback
 *
 * The global JSON file is created on first use, so no project-local `.env` is
 * required. This module stays synchronous because config is read during
 * module construction.
 */

import { expandHome, getTapplackEnvValue } from './tapplack.config.js';

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function raw(key: string): string | undefined {
  return clean(process.env[key]) ?? clean(getTapplackEnvValue(key));
}

export const env = {
  get(key: string, fallback?: string): string | undefined {
    return raw(key) ?? fallback;
  },

  getRequired(key: string, context: string): string {
    const value = raw(key);
    if (!value) {
      throw new Error(
        `Missing required value ${key} (${context}). Set it with \`tapplack config\` or export ${key}.`,
      );
    }
    return value;
  },

  getNumber(key: string, fallback: number): number {
    const value = raw(key);
    if (value === undefined) return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  },

  getBool(key: string, fallback = false): boolean {
    const value = raw(key)?.toLowerCase();
    if (value === undefined) return fallback;
    return ['1', 'true', 'yes', 'on'].includes(value);
  },

  getList(key: string): string[] {
    const value = raw(key);
    if (!value) return [];
    return value
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);
  },

  getPath(key: string, fallbackRelative: string): string {
    const value = raw(key) ?? fallbackRelative;
    return expandHome(value);
  },
} as const;
