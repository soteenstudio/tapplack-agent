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
 * Tolerant JSON extraction for agent output.
 * Models regularly wrap JSON in prose or fenced blocks; this pulls the first
 * balanced object/array out and parses it without throwing on failure.
 */

export function extractJson<T = unknown>(raw: string): T | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  candidates.push(raw.trim());

  for (const candidate of candidates) {
    const parsed = tryParse<T>(candidate);
    if (parsed !== null) return parsed;

    const balanced = sliceBalanced(candidate);
    if (balanced) {
      const fromBalanced = tryParse<T>(balanced);
      if (fromBalanced !== null) return fromBalanced;
    }
  }
  return null;
}

function tryParse<T>(text: string): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Find the first balanced `{...}` or `[...]` region, respecting strings. */
export function sliceBalanced(text: string): string | null {
  const startIdx = firstIndexOfAny(text, ['{', '[']);
  if (startIdx === -1) return null;

  const open = text[startIdx];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') inString = true;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return null;
}

function firstIndexOfAny(text: string, chars: string[]): number {
  let best = -1;
  for (const ch of chars) {
    const idx = text.indexOf(ch);
    if (idx !== -1 && (best === -1 || idx < best)) best = idx;
  }
  return best;
}

/** Coerce unknown to string safely; used when reading model-supplied tool args. */
export function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

export function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}
