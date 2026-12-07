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
 * Bounded subagent delegation.
 *
 * Depth and call budgets are enforced before any model call. Writes are
 * serialized through the shared mutex so two workers cannot overwrite the
 * same file or artifact at the same time.
 */

import type { DelegationSettings, Tool, ToolContext, ToolResult } from '../types.js';

/** Promise-chain mutex. Safe for the single-process CLI and for tests. */
export class WriteMutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export interface DelegateRequest {
  agentId: string;
  task: string;
  context?: string;
}

export type DelegateHandler = (
  request: DelegateRequest,
  ctx: ToolContext,
  depth: number,
) => Promise<{ ok: boolean; text: string }>;

export interface DelegateToolOptions {
  settings: DelegationSettings;
  handler: DelegateHandler;
  /** Consume one call from the run-wide budget. Return false when exhausted. */
  takeCall?: () => boolean;
}

export function createDelegateTool(options: DelegateToolOptions): Tool {
  return {
    definition: {
      name: 'delegate',
      description:
        'Hand a well-scoped task to another configured agent. Use only when parallel expertise or independent review adds value; do not delegate small or linear work.',
      parameters: {
        type: 'object',
        properties: {
          agentId: { type: 'string', description: 'Configured agent id to delegate to.' },
          task: { type: 'string', description: 'Concrete task for the subagent.' },
          context: { type: 'string', description: 'Minimum context the subagent needs.' },
        },
        required: ['agentId', 'task'],
      },
    },
    async execute(args, ctx): Promise<ToolResult> {
      const id = 'delegate';
      const toolCallId = typeof args['toolCallId'] === 'string' ? args['toolCallId'] : id;
      const fail = (content: string): ToolResult => ({ toolCallId, name: id, ok: false, content });

      if (!options.settings.enabled) return fail('Delegation is disabled in configuration.');

      const depth = ctx.depth ?? 0;
      if (depth >= options.settings.maxDepth) {
        return fail(`Delegation depth limit reached (${depth} >= ${options.settings.maxDepth}).`);
      }
      if (options.takeCall && !options.takeCall()) {
        return fail('Subagent call budget exhausted for this run.');
      }

      const agentId = typeof args['agentId'] === 'string' ? args['agentId'].trim() : '';
      const task = typeof args['task'] === 'string' ? args['task'].trim() : '';
      if (!agentId || !task) return fail('Both agentId and task are required.');

      const request: DelegateRequest = {
        agentId,
        task,
        context: typeof args['context'] === 'string' ? args['context'] : undefined,
      };

      const run = async (): Promise<{ ok: boolean; text: string }> =>
        options.handler(request, ctx, depth + 1);

      try {
        const result = ctx.writeMutex ? await ctx.writeMutex.run(run) : await run();
        return {
          toolCallId,
          name: id,
          ok: result.ok,
          content: result.text.slice(0, 12_000),
        };
      } catch (error) {
        return fail(`Delegation failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
