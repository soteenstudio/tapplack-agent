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
 * Bounded user intervention.
 *
 * The CLI decides how a question is presented. In unattended runs the hook
 * resolves immediately with a safe default, so automation never stalls waiting
 * for a human to pick an option.
 */

import type { InterventionSettings, Tool, ToolResult } from '../types.js';

export interface AskUserToolOptions {
  settings: InterventionSettings;
  ask: (question: string, options: string[]) => Promise<string>;
  /** Consume one question from the run-wide budget. Return false when exhausted. */
  takeQuestion?: () => boolean;
}

export function createAskUserTool(options: AskUserToolOptions): Tool {
  return {
    definition: {
      name: 'ask_user',
      description:
        'Ask the operator one bounded question with a few options. Prefer reading code, files or docs and choosing a safe default yourself. Use this only for a decision you cannot verify independently.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'One short question.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'At most a few concrete choices.',
          },
        },
        required: ['question'],
      },
    },
    async execute(args, _ctx): Promise<ToolResult> {
      const toolCallId = typeof args['toolCallId'] === 'string' ? args['toolCallId'] : 'ask_user';
      const fallback = (message: string): ToolResult => ({
        toolCallId,
        name: 'ask_user',
        ok: false,
        content: message,
      });

      if (!options.settings.enabled) {
        return {
          toolCallId,
          name: 'ask_user',
          ok: true,
          content: `Intervention is disabled. Proceeding with the default: ${options.settings.defaultAnswer}`,
        };
      }
      if (options.takeQuestion && !options.takeQuestion()) {
        return fallback('Question budget exhausted for this run. Choose a safe default instead.');
      }

      const question = typeof args['question'] === 'string' ? args['question'].trim() : '';
      if (!question) return fallback('A question is required.');

      const raw = Array.isArray(args['options']) ? args['options'] : [];
      const optionsList = raw
        .filter((option): option is string => typeof option === 'string' && option.trim().length > 0)
        .map((option) => option.trim())
        .slice(0, Math.max(2, options.settings.maxOptions));

      const answer = await options.ask(question, optionsList);
      const safe = answer.trim() || options.settings.defaultAnswer;
      return {
        toolCallId,
        name: 'ask_user',
        ok: true,
        content: `Operator answer: ${safe}`,
      };
    },
  };
}

/** Resolve a default answer when there is no TTY or the deadline passes. */
export function withTimeout<T>(work: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  if (timeoutMs <= 0) return work;
  return new Promise<T>((resolve) => {
    let settled = false;
    const finish = (value: T): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    work.then(finish, () => finish(fallback));
    setTimeout(() => finish(fallback), timeoutMs);
  });
}
