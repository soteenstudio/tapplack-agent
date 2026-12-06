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
 * OpenAI-compatible adapter.
 *
 * One implementation covers: OpenAI, Groq, OpenRouter, Together AI, Mistral,
 * DeepSeek, and local Ollama — they differ only in `baseURL`, API key, and a few
 * optional headers. Tool calling uses the standard `tools` / `tool_calls` shape.
 */

import OpenAI from 'openai';
import { BaseProvider } from './base.js';
import { env } from '../config/env.js';
import { LLMError } from '../utils/errors.js';
import type {
  ConversationMessage,
  FinishReason,
  LLMProvider,
  LLMRequest,
  LLMResponse,
  ProviderId,
  ToolCall,
} from '../types.js';

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export interface OpenAICompatibleOptions {
  id: ProviderId;
  label: string;
  model: string;
  baseUrl: string;
  apiKey?: string;
  keyless?: boolean;
  /** Provider-specific headers, e.g. OpenRouter attribution. */
  defaultHeaders?: Record<string, string>;
}

export class OpenAICompatibleProvider extends BaseProvider implements LLMProvider {
  readonly id: ProviderId;
  readonly label: string;

  private readonly options: OpenAICompatibleOptions;
  private client: OpenAI | null = null;

  constructor(options: OpenAICompatibleOptions) {
    super(options.model);
    this.id = options.id;
    this.label = options.label;
    this.options = options;
  }

  isConfigured(): boolean {
    return this.options.keyless === true || Boolean(this.options.apiKey);
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    this.client ??= new OpenAI({
      apiKey: this.options.apiKey ?? 'not-required',
      baseURL: this.options.baseUrl,
      maxRetries: 0, // the provider chain owns retry policy
      timeout: env.getNumber('REQUEST_TIMEOUT_MS', 120_000),
      ...(this.options.defaultHeaders ? { defaultHeaders: this.options.defaultHeaders } : {}),
    });

    const { value, latencyMs } = await this.timed(async (signal) => {
      const messages = toOpenAIMessages(request.system, request.messages);
      const tools: OpenAI.Chat.Completions.ChatCompletionTool[] | undefined = request.tools?.map(
        (t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters as unknown as Record<string, unknown>,
          },
        }),
      );

      try {
        return await this.client!.chat.completions.create(
          {
            model: this.model,
            messages,
            temperature: request.temperature ?? 0.2,
            max_tokens: request.maxTokens ?? 4096,
            ...(tools && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
          },
          { signal },
        );
      } catch (error) {
        throw this.enhance(error);
      }
    }, request.signal);

    const choice = value.choices[0];
    const message = choice?.message;
    const toolCalls: ToolCall[] = [];

    for (const call of message?.tool_calls ?? []) {
      if (call.type !== 'function') continue;
      toolCalls.push({
        id: call.id,
        name: call.function.name,
        arguments: parseArgs(call.function.arguments, this.id),
      });
    }

    const finishReason: FinishReason =
      toolCalls.length > 0
        ? 'tool_calls'
        : choice?.finish_reason === 'length'
          ? 'length'
          : choice?.finish_reason === 'content_filter'
            ? 'error'
            : 'stop';

    return {
      text: (message?.content ?? '').trim(),
      toolCalls,
      finishReason,
      usage: this.normalizeUsage(value.usage?.prompt_tokens, value.usage?.completion_tokens),
      model: value.model || this.model,
      provider: this.id,
      latencyMs,
    };
  }

  /**
   * Free gateways often surface quota problems as 200-with-error-string or as
   * 400 with a rate-limit message. Re-classify those so fallback triggers.
   */
  private enhance(error: unknown): unknown {
    if (error instanceof OpenAI.APIError) {
      const body = JSON.stringify(error).toLowerCase();
      if (body.includes('rate limit') || body.includes('quota') || body.includes('429')) {
        return new LLMError(`[${this.id}] rate limited: ${error.message}`, {
          kind: 'rate_limit',
          provider: this.id,
          statusCode: error.status ?? 429,
          retryable: true,
          cause: error,
        });
      }
    }
    return error;
  }
}

/** Flatten normalized messages into the flat OpenAI chat format. */
export function toOpenAIMessages(system: string, messages: ConversationMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: system }];

  for (const msg of messages) {
    // Tool results are emitted as their own `tool` role messages.
    const toolResults = msg.content.filter((b) => b.type === 'tool_result');
    const texts = msg.content.filter((b) => b.type === 'text');
    const toolUses = msg.content.filter((b) => b.type === 'tool_use');

    if (msg.role === 'assistant') {
      const text = texts.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim();
      const calls: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[] = toolUses.map((b) => ({
        id: b.type === 'tool_use' ? b.id : '',
        type: 'function',
        function: {
          name: b.type === 'tool_use' ? b.name : '',
          arguments: JSON.stringify(b.type === 'tool_use' ? b.input : {}),
        },
      }));

      if (calls.length > 0) {
        out.push({
          role: 'assistant',
          content: text.length > 0 ? text : null,
          tool_calls: calls,
        });
      } else if (text.length > 0) {
        out.push({ role: 'assistant', content: text });
      }
      continue;
    }

    // user role: text first, then any tool results (OpenAI requires tool msgs)
    const userText = texts.map((b) => (b.type === 'text' ? b.text : '')).join('\n').trim();
    if (userText.length > 0) out.push({ role: 'user', content: userText });

    for (const block of toolResults) {
      if (block.type !== 'tool_result') continue;
      out.push({
        role: 'tool',
        tool_call_id: block.toolUseId,
        content: block.isError ? `ERROR: ${block.content}` : block.content,
      });
    }
  }

  return out;
}

/** Some gateways return arguments as already-parsed JSON; handle both. */
function parseArgs(raw: string, provider: ProviderId): Record<string, unknown> {
  if (!raw || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new LLMError(`[${provider}] model produced invalid tool arguments JSON: ${raw.slice(0, 200)}`, {
      kind: 'invalid_request',
      provider,
      retryable: true, // a retry usually produces well-formed JSON
    });
  }
}
