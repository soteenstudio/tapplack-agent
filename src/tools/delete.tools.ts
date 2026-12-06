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
 * File deletion and rename tools with guardrails.
 *
 * Guardrails:
 *   - All paths are workspace-confined (rejects `..` escapes).
 *   - Deletes only regular files; refuses directories unless `recursive: true`.
 *   - Rename refuses if target already exists unless `overwrite: true`.
 *   - Both tools require `allowNetworkTools` to be false-safe (they are local FS ops).
 */

import { rename, rm, stat } from 'node:fs/promises';
import { resolveInsideWorkspace, toWorkspaceRelative } from './safety.js';
import type { Tool, ToolContext, ToolResult } from '../types.js';

function ok(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: true, content };
}

function fail(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: false, content };
}

/**
 * delete_file — delete a file inside the workspace.
 *
 * Args:
 *   path:        workspace-relative file path (required)
 *   recursive:   if true, also delete directories (default false)
 */
export const deleteFileTool: Tool = {
  definition: {
    name: 'delete_file',
    description:
      'Delete a file inside the workspace. Refuses directories unless recursive:true. ' +
      'Use with caution — deletion is permanent.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Workspace-relative file path to delete, e.g. tmp/old.txt',
        },
        recursive: {
          type: 'boolean',
          description: 'If true, delete directories too (default false)',
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  async execute(args, ctx: ToolContext): Promise<ToolResult> {
    const toolCallId = 'delete_file';
    const relPath = typeof args['path'] === 'string' ? args['path'].trim() : '';
    const recursive = args['recursive'] === true;

    if (!relPath) {
      return fail('delete_file', toolCallId, 'Missing required argument "path"');
    }

    try {
      const abs = resolveInsideWorkspace(ctx.workspaceDir, relPath);
      const info = await stat(abs);

      if (info.isDirectory() && !recursive) {
        return fail(
          'delete_file',
          toolCallId,
          `"${relPath}" is a directory. Set recursive:true to delete directories, or use a file path.`,
        );
      }

      await rm(abs, { recursive, force: true });

      try {
        ctx.onFileChange?.({
          path: toWorkspaceRelative(ctx.workspaceDir, abs),
          before: info.isDirectory() ? '[directory]' : '[deleted]',
          after: '[deleted]',
        });
      } catch {
        // presentation only
      }

      ctx.log(`deleted ${toWorkspaceRelative(ctx.workspaceDir, abs)}`);
      return ok(
        'delete_file',
        toolCallId,
        `Deleted ${relPath} (${info.isDirectory() ? 'directory' : 'file'}${
          recursive ? ', recursive' : ''
        }).`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return fail('delete_file', toolCallId, `Failed to delete "${relPath}": ${message}`);
    }
  },
};

/**
 * rename_file — rename or move a file/directory inside the workspace.
 *
 * Args:
 *   from:   workspace-relative source path (required)
 *   to:     workspace-relative destination path (required)
 *   overwrite: if true, replace target if it exists (default false)
 */
export const renameFileTool: Tool = {
  definition: {
    name: 'rename_file',
    description:
      'Rename or move a file/directory inside the workspace. Refuses if target exists unless overwrite:true.',
    parameters: {
      type: 'object',
      properties: {
        from: {
          type: 'string',
          description: 'Workspace-relative source path, e.g. tmp/old.txt',
        },
        to: {
          type: 'string',
          description: 'Workspace-relative destination path, e.g. tmp/new.txt',
        },
        overwrite: {
          type: 'boolean',
          description: 'If true, replace target if it already exists (default false)',
        },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  async execute(args, ctx: ToolContext): Promise<ToolResult> {
    const toolCallId = 'rename_file';
    const from = typeof args['from'] === 'string' ? args['from'].trim() : '';
    const to = typeof args['to'] === 'string' ? args['to'].trim() : '';
    const overwrite = args['overwrite'] === true;

    if (!from || !to) {
      return fail('rename_file', toolCallId, 'Missing required argument "from" or "to"');
    }

    try {
      const fromAbs = resolveInsideWorkspace(ctx.workspaceDir, from);
      const toAbs = resolveInsideWorkspace(ctx.workspaceDir, to);

      // Target exists?
      let targetExists = false;
      try {
        await stat(toAbs);
        targetExists = true;
      } catch {
        targetExists = false;
      }

      if (targetExists && !overwrite) {
        return fail(
          'rename_file',
          toolCallId,
          `Target "${to}" already exists. Set overwrite:true to replace.`,
        );
      }

      await rename(fromAbs, toAbs);

      try {
        ctx.onFileChange?.({
          path: toWorkspaceRelative(ctx.workspaceDir, toAbs),
          before: toWorkspaceRelative(ctx.workspaceDir, fromAbs),
          after: toWorkspaceRelative(ctx.workspaceDir, toAbs),
        });
      } catch {
        // presentation only
      }

      ctx.log(`renamed ${toWorkspaceRelative(ctx.workspaceDir, fromAbs)} -> ${toWorkspaceRelative(ctx.workspaceDir, toAbs)}`);
      return ok(
        'rename_file',
        toolCallId,
        `Renamed ${from} to ${to}${overwrite ? ' (overwritten)' : ''}.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return fail('rename_file', toolCallId, `Failed to rename "${from}" to "${to}": ${message}`);
    }
  },
};
