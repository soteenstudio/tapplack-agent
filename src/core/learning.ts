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
 * Local learning on the user's device.
 *
 * Entries are time-weighted so an early mistake fades instead of being reused
 * forever. `prune` also caps the store and drops stale entries, which keeps the
 * injected context from growing without bound.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LearningSettings } from '../types.js';

export interface LearningEntry {
  id: string;
  kind: 'task' | 'outcome';
  text: string;
  createdAt: number;
  lastUsedAt: number;
  uses: number;
  weight: number;
}

const DAY_MS = 86_400_000;
const MIN_WEIGHT = 0.05;

function hash(text: string): string {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
}

function resolvePath(path: string): string {
  if (path === '~' || path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

export function defaultLearningPath(): string {
  return join(homedir(), '.tapplack', 'learning.json');
}

export class LearningStore {
  private entries: LearningEntry[] = [];

  constructor(
    private readonly settings: LearningSettings,
    private readonly path = settings.path ?? defaultLearningPath(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  get size(): number {
    return this.entries.length;
  }

  load(): void {
    const file = resolvePath(this.path);
    if (!existsSync(file)) {
      this.entries = [];
      return;
    }
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const items = Array.isArray(raw) ? raw : [];
      this.entries = items
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .map((item) => ({
          id: typeof item['id'] === 'string' ? item['id'] : '',
          kind: item['kind'] === 'outcome' ? ('outcome' as const) : ('task' as const),
          text: typeof item['text'] === 'string' ? item['text'] : '',
          createdAt: typeof item['createdAt'] === 'number' ? item['createdAt'] : this.now(),
          lastUsedAt: typeof item['lastUsedAt'] === 'number' ? item['lastUsedAt'] : this.now(),
          uses: typeof item['uses'] === 'number' ? item['uses'] : 1,
          weight: typeof item['weight'] === 'number' ? item['weight'] : 1,
        }))
        .filter((entry) => entry.id && entry.text);
      this.prune();
    } catch {
      // A broken store must never break a run.
      this.entries = [];
    }
  }

  save(): void {
    const file = resolvePath(this.path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${JSON.stringify(this.entries, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  /** Effective weight after age decay. Old entries lose influence gradually. */
  weightOf(entry: LearningEntry, at = this.now()): number {
    const ageDays = Math.max(0, (at - entry.createdAt) / DAY_MS);
    const life = Math.max(1, this.settings.maxAgeDays);
    return entry.weight * Math.max(0, 1 - ageDays / life);
  }

  /** Remember one observed task/outcome pair. Re-observing strengthens it. */
  observe(task: string, outcome: string, agentId: string): LearningEntry | null {
    if (!this.settings.enabled) return null;
    const text = `${task.trim().slice(0, 240)} :: ${outcome.trim().slice(0, 120)}`;
    if (!text.trim() || text === ' :: ') return null;

    const id = hash(`${agentId}|${text}`);
    const at = this.now();
    const existing = this.entries.find((entry) => entry.id === id);
    if (existing) {
      existing.uses += 1;
      existing.lastUsedAt = at;
      existing.createdAt = at - Math.min(at - existing.createdAt, DAY_MS);
      existing.weight = Math.min(5, existing.weight + 0.5);
      existing.kind = 'outcome';
    } else {
      this.entries.push({
        id,
        kind: 'outcome',
        text,
        createdAt: at,
        lastUsedAt: at,
        uses: 1,
        weight: 1,
      });
    }
    this.prune();
    this.save();
    return this.entries.find((entry) => entry.id === id) ?? null;
  }

  forget(id: string): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.id !== id);
    if (this.entries.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  reset(): void {
    this.entries = [];
    this.save();
  }

  prune(): void {
    const at = this.now();
    const kept = this.entries.filter((entry) => this.weightOf(entry, at) >= MIN_WEIGHT);
    kept.sort((a, b) => this.weightOf(b, at) - this.weightOf(a, at));
    this.entries = kept.slice(0, Math.max(1, this.settings.maxEntries));
  }

  /** Compact context block for a future run. */
  context(maxChars = this.settings.contextChars): string {
    if (!this.settings.enabled || this.entries.length === 0 || maxChars <= 0) return '';
    const at = this.now();
    const ranked = [...this.entries].sort(
      (a, b) => this.weightOf(b, at) - this.weightOf(a, at),
    );
    const lines: string[] = [];
    let used = 0;
    for (const entry of ranked) {
      const line = `- [${entry.kind}] ${entry.text}`;
      if (used + line.length > maxChars) break;
      lines.push(line);
      used += line.length + 1;
    }
    if (lines.length === 0) return '';
    return `## LOCAL LEARNING (observed on this device)\n${lines.join('\n')}`;
  }
}
