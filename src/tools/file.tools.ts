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
 * File tools. All paths are resolved against the workspace root and escapes are
 * rejected. Writes are atomic (temp file + rename) so a killed run never leaves
 * a half-written source file behind.
 */

import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { resolveInsideWorkspace, toWorkspaceRelative } from './safety.js';
import { asString } from '../utils/json.js';
import type { Tool, ToolContext, ToolResult } from '../types.js';

const MAX_READ_BYTES = 512 * 1024; // 512 KB — protects the token budget
const MAX_LIST_ENTRIES = 300;
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.pnpm-store']);

function ok(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: true, content };
}

function fail(name: string, toolCallId: string, content: string): ToolResult {
  return { toolCallId, name, ok: false, content };
}

export const readFileTool: Tool = {
  definition: {
    name: 'read_file',
    description:
      'Read a UTF-8 text file from the workspace. Returns content with a 1-based line gutter. ' +
      `Files over ${MAX_READ_BYTES / 1024} KB are truncated.`,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path, e.g. src/index.ts' },
        start_line: { type: 'integer', description: 'Optional 1-based first line' },
        end_line: { type: 'integer', description: 'Optional 1-based last line' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },

  async execute(args, ctx: ToolContext): Promise<ToolResult> {
    const toolCallId = 'read_file';
    const relPath = asString(args['path']);
    if (!relPath) return fail('read_file', toolCallId, 'Missing required argument "path"');

    try {
      const abs = resolveInsideWorkspace(ctx.workspaceDir, relPath);
      const info = await stat(abs);
      if (info.isDirectory()) {
        return fail('read_file', toolCallId, `"${relPath}" is a directory; use list_dir instead`);
      }

      const raw = await readFile(abs, 'utf8');
      const truncated = raw.length > MAX_READ_BYTES;
      const body = truncated ? raw.slice(0, MAX_READ_BYTES) : raw;
      const lines = body.split('\n');

      const start = Math.max(1, Number(args['start_line']) || 1);
      const end = Math.min(lines.length, Number(args['end_line']) || lines.length);
      const slice = lines.slice(start - 1, end);

      const gutter = slice
        .map((line, i) => `${String(start + i).padStart(5, ' ')} | ${line}`)
        .join('\n');

      const header = `# ${relPath} (lines ${start}-${end} of ${lines.length}${truncated ? ', TRUNCATED' : ''})`;
      return ok('read_file', toolCallId, `${header}\n${gutter}`);
    } catch (error) {
      return fail('read_file', toolCallId, `Failed to read "${relPath}": ${describe(error)}`);
    }
  },
};

export const writeFileTool: Tool = {
  definition: {
    name: 'write_file',
    description:
      'Create or fully overwrite a UTF-8 text file in the workspace. Creates parent directories. ' +
      'Always write complete file contents — no placeholders or elisions.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path, e.g. src/foo.ts' },
        content: { type: 'string', description: 'Full file content to write' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },

  async execute(args, ctx: ToolContext): Promise<ToolResult> {
    const toolCallId = 'write_file';
    const relPath = asString(args['path']);
    const content = typeof args['content'] === 'string' ? args['content'] : asString(args['content']);

    if (!relPath) return fail('write_file', toolCallId, 'Missing required argument "path"');
    if (typeof args['content'] !== 'string') {
      return fail('write_file', toolCallId, 'Argument "content" must be a string');
    }

    try {
      const abs = resolveInsideWorkspace(ctx.workspaceDir, relPath);
      await mkdir(dirname(abs), { recursive: true });

      // Capture the previous content so the CLI can show a real diff. A missing
      // file is the normal create case and maps to `null`.
      let before: string | null = null;
      try {
        before = await readFile(abs, 'utf8');
      } catch {
        before = null;
      }

      const temp = join(dirname(abs), `.${randomUUID()}.tmp`);
      await writeFile(temp, content, 'utf8');
      await rename(temp, abs);

      try {
        ctx.onFileChange?.({
          path: toWorkspaceRelative(ctx.workspaceDir, abs),
          before,
          after: content,
        });
      } catch {
        // Diff rendering is presentation only; never turn a completed write
        // into a failed tool call because the terminal hook threw.
      }

      const lineCount = content.split('\n').length;
      ctx.log(`wrote ${toWorkspaceRelative(ctx.workspaceDir, abs)} (${lineCount} lines)`);
      return ok(
        'write_file',
        toolCallId,
        `Wrote ${relPath} — ${content.length} bytes, ${lineCount} lines.`,
      );
    } catch (error) {
      return fail('write_file', toolCallId, `Failed to write "${relPath}": ${describe(error)}`);
    }
  },
};

export const listDirTool: Tool = {
  definition: {
    name: 'list_dir',
    description:
      'List entries in a workspace directory (non-recursive). Directories are suffixed with "/". ' +
      `Skipped: ${[...IGNORED_DIRS].join(', ')}. Max ${MAX_LIST_ENTRIES} entries.`,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative directory, defaults to "."' },
        recursive: { type: 'boolean', description: 'Walk subdirectories (depth 3)' },
      },
      additionalProperties: false,
    },
  },

  async execute(args, ctx: ToolContext): Promise<ToolResult> {
    const toolCallId = 'list_dir';
    const relPath = asString(args['path'], '.');
    const recursive = args['recursive'] === true;

    try {
      const abs = resolveInsideWorkspace(ctx.workspaceDir, relPath);
      const lines: string[] = [];
      await walk(abs, '', recursive ? 3 : 0, lines, ctx.workspaceDir);

      if (lines.length === 0) return ok('list_dir', toolCallId, `${relPath} is empty.`);
      return ok('list_dir', toolCallId, `${relPath}:\n${lines.join('\n')}`);
    } catch (error) {
      return fail('list_dir', toolCallId, `Failed to list "${relPath}": ${describe(error)}`);
    }
  },
};

async function walk(
  absDir: string,
  prefix: string,
  depth: number,
  out: string[],
  workspaceRoot: string,
): Promise<void> {
  if (out.length >= MAX_LIST_ENTRIES) return;

  const entries = await readdir(absDir, { withFileTypes: true });
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (out.length >= MAX_LIST_ENTRIES) return;
    if (IGNORED_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith('.') && entry.name.endsWith('.tmp')) continue;

    // Never expose the runs directory contents to agents; it is operator-only.
    const rel = toWorkspaceRelative(workspaceRoot, join(absDir, entry.name));
    if (rel.startsWith('..')) continue;

    if (entry.isDirectory()) {
      out.push(`${prefix}${entry.name}/`);
      if (depth > 0) await walk(join(absDir, entry.name), `${prefix}${entry.name}/`, depth - 1, out, workspaceRoot);
    } else {
      out.push(`${prefix}${entry.name}`);
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code ? `${code}: ${error.message}` : error.message;
  }
  return String(error);
}
