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
 * Retry with exponential backoff + full jitter.
 *
 * Designed for free-tier APIs: honours `Retry-After`, never sleeps longer than
 * the configured ceiling, and gives up immediately on non-retryable errors
 * (auth, invalid request) so we fail over to another provider instead.
 */

import { LLMError } from './errors.js';

export interface BackoffOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  signal?: AbortSignal;
  /** Called before each wait, useful for logging. */
  onRetry?: (info: { attempt: number; delayMs: number; error: LLMError }) => void;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function computeDelay(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const exponential = baseDelayMs * 2 ** (attempt - 1);
  const jitter = Math.random() * baseDelayMs; // full jitter, keeps thundering herd down
  return Math.min(exponential + jitter, maxDelayMs);
}

/**
 * Execute `fn`, retrying retryable {@link LLMError}s up to `attempts` times.
 * The final error is always rethrown so callers can decide on fallback.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: BackoffOptions): Promise<T> {
  const { attempts, baseDelayMs, maxDelayMs, signal, onRetry } = options;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const isLLM = error instanceof LLMError;
      const retryable = isLLM ? error.retryable : false;
      const isLast = attempt === attempts;

      if (!retryable || isLast || signal?.aborted) break;

      const delayMs =
        isLLM && error.retryAfterMs
          ? Math.min(error.retryAfterMs, maxDelayMs)
          : computeDelay(attempt, baseDelayMs, maxDelayMs);

      onRetry?.({ attempt, delayMs, error: error as LLMError });
      await sleep(delayMs, signal);
    }
  }

  throw lastError;
}
