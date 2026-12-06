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
 * Provider factory + resilient fallback chain.
 *
 * Construction is cheap and cached per (provider, model) pair. The *chain* is
 * where resilience lives: on a 429 / 5xx / timeout we retry the same provider
 * with exponential backoff, and when that still fails we move to the next
 * provider in the role's configured order. A successful response returns the
 * provider actually used so the agent can log it honestly.
 */

import { AnthropicProvider } from './anthropic.provider.js';
import { GeminiProvider } from './gemini.provider.js';
import { OpenAICompatibleProvider } from './openai-compatible.provider.js';
import { env } from '../config/env.js';
import { getProviderConfig } from '../config/company.config.js';
import { ProviderChainError, toLLMError } from '../utils/errors.js';
import { withRetry } from '../utils/retry.js';
import type {
  CompanyConfig,
  LLMProvider,
  LLMRequest,
  LLMResponse,
  ProviderConfig,
  ProviderId,
  RuntimeConfig,
} from '../types.js';

export class ProviderFactory {
  private readonly config: CompanyConfig;
  private readonly cache = new Map<string, LLMProvider>();

  constructor(config: CompanyConfig) {
    this.config = config;
  }

  /** Build (or reuse) a single provider adapter with an explicit model. */
  get(providerId: ProviderId, modelOverride?: string): LLMProvider {
    const providerConfig = getProviderConfig(this.config, providerId);
    const model = modelOverride ?? this.resolveModel(providerConfig);
    const cacheKey = `${providerId}::${model}`;

    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const adapter = this.instantiate(providerConfig, model);
    this.cache.set(cacheKey, adapter);
    return adapter;
  }

  /** Which providers in a chain are actually usable right now. */
  describeChain(chain: ProviderId[]): Array<{ id: ProviderId; label: string; configured: boolean }> {
    return chain.map((id) => {
      const provider = this.get(id);
      return { id, label: provider.label, configured: provider.isConfigured() };
    });
  }

  /**
   * Try each provider in order. Within a provider, retry transient failures with
   * exponential backoff; on exhaustion or a hard error, fall through to the next.
   */
  async resolveChain(params: {
    chain: ProviderId[];
    request: LLMRequest;
    runtime: RuntimeConfig;
    modelFor?: (id: ProviderId) => string | undefined;
    onAttempt?: (info: { provider: ProviderId; model: string; attempt: number; delayMs?: number; error?: Error }) => void;
  }): Promise<LLMResponse> {
    const { chain, request, runtime, modelFor, onAttempt } = params;
    const failures: Array<{ provider: string; error: Error }> = [];

    for (const providerId of chain) {
      const provider = this.get(providerId, modelFor?.(providerId));

      if (!provider.isConfigured()) {
        failures.push({ provider: providerId, error: new Error('not configured (missing credentials)') });
        continue;
      }

      try {
        const response = await withRetry(
          () => provider.complete(request),
          {
            attempts: Math.max(1, runtime.retryAttempts),
            baseDelayMs: runtime.retryBaseDelayMs,
            maxDelayMs: runtime.retryMaxDelayMs,
            ...(request.signal ? { signal: request.signal } : {}),
            onRetry: ({ attempt, delayMs, error }) =>
              onAttempt?.({
                provider: providerId,
                model: provider.model ?? 'unknown',
                attempt,
                delayMs,
                error,
              }),
          },
        );
        return response;
      } catch (error) {
        const normalized = error instanceof Error ? error : toLLMError(error, providerId);
        failures.push({ provider: providerId, error: normalized });

        // Abort signal: stop the chain entirely, do not burn other providers.
        if (request.signal?.aborted) throw normalized;

        // Auth errors on one provider are worth still trying the next one,
        // since chains are explicitly ordered by operator preference.
        continue;
      }
    }

    throw new ProviderChainError(chain.join(' -> '), failures);
  }

  private resolveModel(providerConfig: ProviderConfig): string {
    if (providerConfig.modelEnv) {
      const override = env.get(providerConfig.modelEnv);
      if (override) return override;
    }
    return providerConfig.defaultModel;
  }

  private instantiate(providerConfig: ProviderConfig, model: string): LLMProvider {
    switch (providerConfig.kind) {
      case 'gemini':
        return new GeminiProvider(model);

      case 'anthropic':
        return new AnthropicProvider(model);

      case 'openai-compatible': {
        const apiKeyEnv = providerConfig.apiKeyEnv;
        const baseUrlEnv = providerConfig.baseUrlEnv;
        const baseUrl =
          (baseUrlEnv ? env.get(baseUrlEnv) : undefined) ?? providerConfig.defaultBaseUrl;

        if (!baseUrl) {
          throw new Error(`Provider "${providerConfig.id}" has no base URL configured`);
        }

        return new OpenAICompatibleProvider({
          id: providerConfig.id,
          label: providerConfig.label,
          model,
          baseUrl,
          ...(apiKeyEnv ? { apiKey: env.get(apiKeyEnv) } : {}),
          ...(providerConfig.keyless ? { keyless: true } : {}),
          ...(providerConfig.id === 'openrouter'
            ? {
                defaultHeaders: {
                  'HTTP-Referer': 'https://github.com/tapplack-agent/tapplack',
                  'X-Title': this.config.name,
                },
              }
            : {}),
        });
      }
    }
  }
}
