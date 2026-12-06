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
 * Google Gemini adapter (@google/genai).
 * Maps the normalized conversation to `contents` and Gemini's functionCall /
 * functionResponse parts, so tool calling works identically to other providers.
 */

import { GoogleGenAI } from '@google/genai';
import { BaseProvider } from './base.js';
import { env } from '../config/env.js';
import type {
  ContentBlock,
  ConversationMessage,
  FinishReason,
  LLMProvider,
  LLMRequest,
  LLMResponse,
  ProviderId,
  ToolCall,
} from '../types.js';

interface GeminiPart {
  text?: string;
  thought?: boolean;
  /** Opaque token that must travel back with the part that carried it. */
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiToolDecl {
  functionDeclarations: Array<{
    name: string;
    description: string;
    parametersJsonSchema: Record<string, unknown>;
  }>;
}

interface GeminiResponse {
  text?: string;
  functionCalls?: Array<{ name?: string; args?: Record<string, unknown>; id?: string }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  candidates?: Array<{
    finishReason?: string;
    content?: { role?: string; parts?: GeminiPart[] };
  }>;
}

export class GeminiProvider extends BaseProvider implements LLMProvider {
  readonly id: ProviderId = 'gemini';
  readonly label = 'Google Gemini';

  private client: GoogleGenAI | null = null;
  private readonly apiKey: string | undefined;

  constructor(model: string) {
    super(model);
    this.apiKey = env.get('GEMINI_API_KEY');
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    if (!this.apiKey) throw this.missingKey('GEMINI_API_KEY');
    this.client ??= new GoogleGenAI({ apiKey: this.apiKey });

    const { value, latencyMs } = await this.timed((signal) => {
      const config: Record<string, unknown> = {
        systemInstruction: request.system,
        temperature: request.temperature ?? 0.3,
        maxOutputTokens: request.maxTokens ?? 4096,
        abortSignal: signal,
      };

      if (request.tools && request.tools.length > 0) {
        const tools: GeminiToolDecl[] = [
          {
            functionDeclarations: request.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parametersJsonSchema: t.parameters as unknown as Record<string, unknown>,
            })),
          },
        ];
        config['tools'] = tools;
      }

      const payload = { model: this.model, contents: toGeminiContents(request.messages), config };
      // Cast: SDK config type drifts between minor versions; the shape above is stable.
      return this.generate(payload);
    }, request.signal);

    const rawParts = value.candidates?.[0]?.content?.parts ?? [];

    const toolCalls: ToolCall[] = (value.functionCalls ?? []).map((call, index) => ({
      id: call.id ?? `gemini_${Date.now()}_${index}`,
      name: call.name ?? 'unknown',
      arguments: call.args ?? {},
    }));

    // Read function calls first: the `response.text` getter warns when the
    // candidate contains non-text parts. Prefer text from the raw parts, and
    // only touch `value.text` for a pure text response.
    const textParts = rawParts
      .filter((part): part is GeminiPart & { text: string } => typeof part.text === 'string' && !part.thought)
      .map((part) => part.text);
    if (textParts.length === 0 && toolCalls.length === 0 && value.text) {
      textParts.push(value.text);
    }

    const finishRaw = value.candidates?.[0]?.finishReason ?? '';
    const finishReason: FinishReason = toolCalls.length > 0
      ? 'tool_calls'
      : finishRaw === 'MAX_TOKENS'
        ? 'length'
        : 'stop';

    const usage = this.normalizeUsage(
      value.usageMetadata?.promptTokenCount,
      value.usageMetadata?.candidatesTokenCount,
    );

    return {
      text: textParts.join('\n').trim(),
      toolCalls,
      finishReason,
      usage,
      model: this.model,
      provider: this.id,
      latencyMs,
      ...(rawParts.length > 0 ? { providerRaw: rawParts } : {}),
    };
  }

  private async generate(payload: { model: string; contents: GeminiContent[]; config: Record<string, unknown> }): Promise<GeminiResponse> {
    if (!this.client) throw this.missingKey('GEMINI_API_KEY');
    const models = this.client.models as unknown as {
      generateContent(input: typeof payload): Promise<GeminiResponse>;
    };
    return models.generateContent(payload);
  }
}

/** Convert normalized messages into Gemini contents (user/model roles). */
export function toGeminiContents(messages: ConversationMessage[]): GeminiContent[] {
  const out: GeminiContent[] = [];

  for (const msg of messages) {
    const role: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';

    // Replay the exact parts Gemini returned for assistant turns. The
    // normalized tool_use blocks drop `thoughtSignature`, which Gemini rejects
    // on the next tool round with "Function call is missing a thought_signature".
    const rawParts = msg.role === 'assistant' ? toRawGeminiParts(msg.providerRaw) : null;
    if (rawParts) {
      out.push({ role, parts: rawParts });
      continue;
    }

    const parts: GeminiPart[] = [];

    for (const block of msg.content) {
      parts.push(...toGeminiPart(block));
    }
    if (parts.length === 0) continue;
    out.push({ role, parts });
  }
  return out;
}

/** Validate and unwrap the raw part array previously stored on a message. */
function toRawGeminiParts(raw: unknown): GeminiPart[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const parts: GeminiPart[] = [];
  for (const part of raw) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return null;
    const candidate = part as GeminiPart;
    const isKnown =
      typeof candidate.text === 'string' ||
      candidate.functionCall !== undefined ||
      candidate.functionResponse !== undefined;
    if (!isKnown) return null;
    parts.push(candidate);
  }
  return parts;
}

function toGeminiPart(block: ContentBlock): GeminiPart[] {
  if (block.type === 'text') {
    return block.text.trim().length > 0 ? [{ text: block.text }] : [];
  }
  if (block.type === 'tool_use') {
    return [{ functionCall: { name: block.name, args: block.input } }];
  }
  // Gemini pairs function responses by name, not by id.
  const response: Record<string, unknown> = block.isError
    ? { error: block.content }
    : { result: block.content };
  return [{ functionResponse: { name: block.name, response } }];
}
