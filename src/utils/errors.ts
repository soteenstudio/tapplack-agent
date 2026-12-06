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
 * Typed error hierarchy. Providers normalize SDK-specific errors into these so
 * the retry/fallback layer only reasons about `kind` and `retryable`.
 */

export type ErrorKind =
  | 'rate_limit'
  | 'auth'
  | 'network'
  | 'timeout'
  | 'invalid_request'
  | 'server'
  | 'content_filter'
  | 'unknown';

export interface LLMErrorOptions {
  kind: ErrorKind;
  provider: string;
  statusCode?: number;
  retryable: boolean;
  retryAfterMs?: number;
  cause?: unknown;
}

export class LLMError extends Error {
  readonly kind: ErrorKind;
  readonly provider: string;
  readonly statusCode: number | undefined;
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, options: LLMErrorOptions) {
    super(message, { cause: options.cause });
    this.name = 'LLMError';
    this.kind = options.kind;
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Raised when every provider in a chain has failed. */
export class ProviderChainError extends Error {
  readonly failures: Array<{ provider: string; error: Error }>;

  constructor(chainLabel: string, failures: Array<{ provider: string; error: Error }>) {
    const detail = failures
      .map((f) => `  - ${f.provider}: ${f.error.message.slice(0, 300)}`)
      .join('\n');
    super(`All providers failed for ${chainLabel}:\n${detail}`);
    this.name = 'ProviderChainError';
    this.failures = failures;
  }
}

/** Raised when a required workspace/config precondition is not met. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const RATE_LIMIT_HINTS = [
  'rate limit',
  'rate_limit',
  'too many requests',
  '429',
  'quota exceeded',
  'resource_exhausted',
  'resource exhausted',
  'overloaded',
];

const AUTH_HINTS = ['401', '403', 'invalid api key', 'unauthorized', 'permission denied', 'api key'];

const TIMEOUT_HINTS = ['timeout', 'timed out', 'etimedout', 'aborted'];

const NETWORK_HINTS = ['econnrefused', 'enotfound', 'fetch failed', 'socket hang up', 'network', 'econnreset'];

const SERVER_HINTS = ['500', '502', '503', '504', 'internal server error', 'bad gateway', 'unavailable'];

function includesAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

function extractStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as Record<string, unknown>;
  const status = candidate['status'] ?? candidate['statusCode'] ?? candidate['code'];
  if (typeof status === 'number' && status >= 100 && status < 600) return status;
  if (typeof status === 'string' && /^\d{3}$/.test(status)) return Number(status);
  return undefined;
}

/**
 * Normalize any thrown value from an SDK into an {@link LLMError}.
 * Status codes win; otherwise we fall back to message heuristics because
 * several providers (notably free-tier gateways) return 200 with an error body.
 */
export function toLLMError(error: unknown, provider: string): LLMError {
  if (error instanceof LLMError) return error;

  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error);
  const lower = message.toLowerCase();
  const status = extractStatus(error);

  let kind: ErrorKind = 'unknown';
  let retryable = false;

  if (status === 429 || includesAny(lower, RATE_LIMIT_HINTS)) {
    kind = 'rate_limit';
    retryable = true;
  } else if (status === 401 || status === 403 || includesAny(lower, AUTH_HINTS)) {
    kind = 'auth';
    retryable = false;
  } else if (error instanceof Error && error.name === 'AbortError') {
    kind = 'timeout';
    retryable = true;
  } else if (includesAny(lower, TIMEOUT_HINTS)) {
    kind = 'timeout';
    retryable = true;
  } else if (status === 404) {
    kind = 'invalid_request';
    retryable = false;
  } else if (status !== undefined && status >= 500 && status < 600) {
    kind = 'server';
    retryable = true;
  } else if (includesAny(lower, SERVER_HINTS)) {
    kind = 'server';
    retryable = true;
  } else if (includesAny(lower, NETWORK_HINTS)) {
    kind = 'network';
    retryable = true;
  } else if (status === 400 || status === 422) {
    kind = 'invalid_request';
    retryable = false;
  } else if (lower.includes('safety') || lower.includes('blocked')) {
    kind = 'content_filter';
    retryable = false;
  }

  // Honour Retry-After header if the SDK exposed it.
  let retryAfterMs: number | undefined;
  if (typeof error === 'object' && error !== null) {
    const headers = (error as Record<string, unknown>)['headers'];
    if (headers && typeof headers === 'object') {
      const raw = (headers as Record<string, unknown>)['retry-after'];
      const seconds = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
      if (Number.isFinite(seconds) && seconds > 0) retryAfterMs = seconds * 1000;
    }
  }

  return new LLMError(`[${provider}] ${message}`, {
    kind,
    provider,
    statusCode: status,
    retryable,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    cause: error,
  });
}
