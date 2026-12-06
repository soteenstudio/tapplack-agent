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
 * Shared plumbing for adapters: timing, usage normalization, and per-request
 * timeout/abort composition. Adapters stay thin; behaviour lives here.
 */

import { LLMError, toLLMError } from '../utils/errors.js';
import { env } from '../config/env.js';
import type { LLMUsage, ProviderId } from '../types.js';

export abstract class BaseProvider {
  abstract readonly id: ProviderId;
  abstract readonly label: string;
  readonly model: string;

  protected constructor(model: string) {
    this.model = model;
  }

  abstract isConfigured(): boolean;

  /** Wrap a provider call with timeout + error normalization. */
  protected async timed<T>(fn: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<{ value: T; latencyMs: number }> {
    const started = performance.now();
    try {
      const value = await fn(this.composeSignal(signal));
      return { value, latencyMs: Math.round(performance.now() - started) };
    } catch (error) {
      throw toLLMError(error, this.id);
    }
  }

  protected composeSignal(signal?: AbortSignal): AbortSignal {
    const timeoutMs = env.getNumber('REQUEST_TIMEOUT_MS', 120_000);
    const timeout = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  protected normalizeUsage(input: number | undefined, output: number | undefined): LLMUsage {
    const inputTokens = Math.max(0, Math.round(input ?? 0));
    const outputTokens = Math.max(0, Math.round(output ?? 0));
    return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
  }

  protected missingKey(name: string): LLMError {
    return new LLMError(`[${this.id}] ${name} is not set`, {
      kind: 'auth',
      provider: this.id,
      retryable: false,
    });
  }
}
