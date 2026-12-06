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
 * One-call answer path.
 *
 * Informational questions do not need the full workflow. This module asks the
 * configured primary agent's provider chain a single, tool-free question so the
 * user gets an answer without writing files or paying for a multi-agent run.
 *
 * Primary agent:
 *   - single mode: `singleAgent`
 *   - multi mode:  `finalAgent`, else the first `workflowOrder` agent
 */

import { userText } from '../types.js';
import type { CompanyConfig, ProviderId, RoleConfig } from '../types.js';
import type { ProviderFactory } from '../providers/provider.factory.js';

export interface QuickAnswer {
  text: string;
  provider: ProviderId;
  model: string;
  totalTokens: number;
  latencyMs: number;
}

const QUICK_ANSWER_PROMPT = `# ROLE: Tapplack quick answer
Answer the user's question directly in the language they used.

Rules:
- Lead with the answer. No preamble, no "great question", no restating.
- Be concise: the shortest complete answer that is actually useful.
- Use plain Markdown; code fences carry a language tag.
- If the request actually requires building or changing files, say that in one
  line and suggest a concrete task instead of pretending to do it.
- Do not claim to have read files, run commands, or measured anything.
- Do not use tools. This is a single, read-only answer.`;

function primaryRole(config: CompanyConfig): RoleConfig {
  const id =
    config.mode === 'single'
      ? config.singleAgent
      : (config.finalAgent ?? config.workflowOrder[0] ?? config.singleAgent);
  const role = config.roles[id];
  if (!role) throw new Error(`Primary agent "${id}" is not defined in the config`);
  return role;
}

export async function quickAnswer(
  config: CompanyConfig,
  factory: ProviderFactory,
  question: string,
  signal?: AbortSignal,
): Promise<QuickAnswer> {
  const role = primaryRole(config);
  const response = await factory.resolveChain({
    chain: [role.provider, ...role.fallback],
    runtime: config.runtime,
    request: {
      system: QUICK_ANSWER_PROMPT,
      messages: [userText(question)],
      temperature: 0.2,
      maxTokens: Math.min(1_200, role.maxTokens),
      ...(signal ? { signal } : {}),
    },
  });

  return {
    text: response.text.trim() || '(the provider returned an empty answer)',
    provider: response.provider,
    model: response.model,
    latencyMs: response.latencyMs,
    totalTokens: response.usage.totalTokens,
  };
}
