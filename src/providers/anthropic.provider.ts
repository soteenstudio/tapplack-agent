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
 * Anthropic Claude adapter (@anthropic-ai/sdk).
 * The normalized conversation is already almost Claude-shaped; this file mostly
 * maps tool declarations and finish reasons.
 */

import Anthropic from '@anthropic-ai/sdk';
import { BaseProvider } from './base.js';
import { env } from '../config/env.js';
import type {
  ConversationMessage,
  FinishReason,
  LLMProvider,
  LLMRequest,
  LLMResponse,
  ProviderId,
  ToolCall,
} from '../types.js';

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

interface AnthropicMessageParam {
  role: 'user' | 'assistant';
  content: AnthropicContentBlock[];
}

interface AnthropicTool {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export class AnthropicProvider extends BaseProvider implements LLMProvider {
  readonly id: ProviderId = 'anthropic';
  readonly label = 'Anthropic Claude';

  private client: Anthropic | null = null;
  private readonly apiKey: string | undefined;

  constructor(model: string) {
    super(model);
    this.apiKey = env.get('ANTHROPIC_API_KEY');
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    if (!this.apiKey) throw this.missingKey('ANTHROPIC_API_KEY');
    this.client ??= new Anthropic({ apiKey: this.apiKey, maxRetries: 0 });

    const { value, latencyMs } = await this.timed(async (signal) => {
      const tools: AnthropicTool[] | undefined = request.tools?.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));

      // Note: current Claude models reject `temperature`; determinism is expressed
      // through `output_config.effort` instead. request.temperature is therefore
      // used only by providers that still accept it.
      return this.client!.messages.create(
        {
          model: this.model,
          system: request.system,
          messages: toAnthropicMessages(request.messages),
          max_tokens: request.maxTokens ?? 4096,
          ...(tools && tools.length > 0 ? { tools } : {}),
        },
        { signal, timeout: request.signal ? undefined : 120_000 },
      );
    }, request.signal);

    const textParts: string[] = [];
    const toolCalls: ToolCall[] = [];

    for (const block of value.content) {
      if (block.type === 'text') textParts.push(block.text);
      else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          arguments: (block.input ?? {}) as Record<string, unknown>,
        });
      }
    }

    const finishReason: FinishReason =
      value.stop_reason === 'tool_use'
        ? 'tool_calls'
        : value.stop_reason === 'max_tokens'
          ? 'length'
          : 'stop';

    return {
      text: textParts.join('\n').trim(),
      toolCalls,
      finishReason,
      usage: this.normalizeUsage(value.usage?.input_tokens, value.usage?.output_tokens),
      model: this.model,
      provider: this.id,
      latencyMs,
    };
  }
}

/**
 * Anthropic rejects consecutive same-role turns, so adjacent messages of the
 * same role are merged. Tool results must live in a user turn — the agent engine
 * already emits them that way.
 */
export function toAnthropicMessages(messages: ConversationMessage[]): AnthropicMessageParam[] {
  const out: AnthropicMessageParam[] = [];

  for (const msg of messages) {
    const content: AnthropicContentBlock[] = [];

    for (const block of msg.content) {
      if (block.type === 'text') {
        if (block.text.trim().length > 0) content.push({ type: 'text', text: block.text });
      } else if (block.type === 'tool_use') {
        content.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
      } else {
        content.push({
          type: 'tool_result',
          tool_use_id: block.toolUseId,
          content: block.content,
          ...(block.isError ? { is_error: true } : {}),
        });
      }
    }

    if (content.length === 0) continue;

    const last = out.at(-1);
    if (last && last.role === msg.role) last.content.push(...content);
    else out.push({ role: msg.role, content });
  }

  return out;
}
