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
 * Tool registry. Roles declare tool names in `company.config.ts`; the agent
 * resolves those names here. Unknown names are a config error, surfaces loudly.
 */

import { listDirTool, readFileTool, writeFileTool } from './file.tools.js';
import { createRunCommandTool } from './command.tool.js';
import { createWebFetchTool, createWebSearchTool } from './web.tools.js';
import { deleteFileTool, renameFileTool } from './delete.tools.js';
import type { Tool, ToolContext, ToolName, ToolResult } from '../types.js';

export type { Tool } from '../types.js';
export { SafetyError } from './safety.js';

export function createToolRegistry(allowNetwork: boolean): Map<ToolName, Tool> {
  const tools: Tool[] = [
    readFileTool,
    writeFileTool,
    deleteFileTool,
    renameFileTool,
    listDirTool,
    createRunCommandTool(allowNetwork),
    createWebSearchTool(allowNetwork),
    createWebFetchTool(allowNetwork),
  ];
  return new Map(tools.map((tool) => [tool.definition.name as ToolName, tool]));
}

export function resolveTools(registry: Map<ToolName, Tool>, names: ToolName[]): Tool[] {
  const resolved: Tool[] = [];
  for (const name of names) {
    const tool = registry.get(name);
    if (!tool) throw new Error(`Role requests tool "${name}" which is not registered`);
    resolved.push(tool);
  }
  return resolved;
}

/** Execute a tool with a guard so a thrown tool never kills the agent loop. */
export async function executeTool(
  tool: Tool,
  callId: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    const result = await tool.execute(args, ctx);
    return { ...result, toolCallId: callId };
  } catch (error) {
    // A tool must never throw out of the executor. Normalize any thrown value
    // into a failed ToolResult and keep the full stack trace in the content so
    // it can be offloaded to a temp file by the agent's error-handling pipeline.
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    const content = stack ? `${message}\n\nSTACK TRACE:\n${stack}` : message;
    return {
      toolCallId: callId,
      name: tool.definition.name,
      ok: false,
      content,
    };
  }
}
