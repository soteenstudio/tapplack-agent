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
 * Third-party skill loader.
 *
 * A skill is a Markdown instruction pack. Skills can be:
 *   - declared inline in the global JSON (`skills.<id>.instructions`),
 *   - pointed at a file/directory (`skills.<id>.path`), or
 *   - discovered on disk from `<dir>/.tapplack/skills/<id>/SKILL.md`.
 *
 * Discovery order (later wins):
 *   ~/.tapplack/skills
 *   <cwd>/.tapplack/skills
 *   <workspace>/.tapplack/skills
 *   config-defined skills
 *
 * The loader is synchronous because `loadCompanyConfig()` is synchronous and is
 * called during module construction. Broken skill files are skipped, not fatal,
 * so one bad third-party pack cannot take the CLI down.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { expandHome, isSkillId } from '../config/tapplack.config.js';
import type { TapplackSkillSettings } from '../config/tapplack.config.js';
import type { SkillDefinition } from '../types.js';

const MAX_INSTRUCTIONS_CHARS = 40_000;
const MAX_DESCRIPTION_CHARS = 280;
const SKILL_FILENAMES = ['SKILL.md', 'skill.md', 'SKILL.markdown', 'skill.markdown'];

interface SkillDocument {
  name?: string;
  description?: string;
  body: string;
}

interface SkillFile {
  text: string;
  dir: string;
}

/** Parse optional `---` frontmatter plus the Markdown body. */
export function parseSkillDocument(text: string): SkillDocument {
  const normalized = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  let body = normalized.trim();
  let frontmatter: Record<string, string> = {};

  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---', 4);
    if (end !== -1) {
      const block = body.slice(4, end);
      frontmatter = parseFrontmatter(block);
      body = body.slice(end + 4).trim();
    }
  }

  const name = frontmatter['name']?.trim() || headingOf(body);
  const description =
    frontmatter['description']?.trim() || firstParagraph(body) || name || '';

  return {
    ...(name ? { name } : {}),
    ...(description ? { description: trimText(description, MAX_DESCRIPTION_CHARS) } : {}),
    body,
  };
}

function parseFrontmatter(block: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    let value = line.slice(colon + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && value) result[key] = value;
  }
  return result;
}

function headingOf(body: string): string | undefined {
  const match = /^#\s+(.+)$/m.exec(body);
  return match?.[1]?.trim();
}

function firstParagraph(body: string): string | undefined {
  const lines = body.split('\n');
  const collected: string[] = [];
  let started = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!started) {
      if (!line || line.startsWith('#') || line.startsWith('---') || line.startsWith('```')) {
        continue;
      }
      started = true;
    }
    if (!line) break;
    collected.push(line);
  }
  return collected.length > 0 ? collected.join(' ') : undefined;
}

function trimText(text: string, max: number): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length <= max ? compact : `${compact.slice(0, max - 1)}…`;
}

function readSkillFile(path: string): SkillFile | null {
  const target = expandHome(path);
  if (!existsSync(target)) return null;

  const stat = statSync(target);
  if (stat.isDirectory()) {
    const file = SKILL_FILENAMES.map((name) => join(target, name)).find((candidate) =>
      existsSync(candidate),
    );
    if (!file) {
      // Allow a directory with exactly one Markdown file.
      const markdown = readdirSync(target)
        .filter((name) => name.toLowerCase().endsWith('.md'))
        .map((name) => join(target, name));
      if (markdown.length !== 1) return null;
      return { text: readFileSync(markdown[0]!, 'utf8'), dir: target };
    }
    return { text: readFileSync(file, 'utf8'), dir: target };
  }

  if (stat.isFile() && target.toLowerCase().endsWith('.md')) {
    return { text: readFileSync(target, 'utf8'), dir: dirname(target) };
  }
  return null;
}

function toDefinition(
  id: string,
  source: SkillDefinition['source'],
  file: SkillFile,
): SkillDefinition {
  const doc = parseSkillDocument(file.text);
  const fallbackName = id.replace(/[-_]/g, ' ');
  return {
    id,
    name: doc.name ?? fallbackName,
    description: doc.description ?? fallbackName,
    instructions: trimTextKeepLines(doc.body || doc.description || fallbackName),
    source,
    dir: file.dir,
  };
}

function trimTextKeepLines(text: string, max = MAX_INSTRUCTIONS_CHARS): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[... skill truncated at ${max} chars ...]`;
}

/** Load one skill from a file or directory. */
export function loadSkillFromPath(
  id: string,
  path: string,
  source: SkillDefinition['source'] = 'config',
): SkillDefinition | null {
  if (!isSkillId(id)) return null;
  const file = readSkillFile(path);
  return file ? toDefinition(id, source, file) : null;
}

/** Scan `<dir>/<id>/SKILL.md` (or a single `.md` per subdirectory). */
export function discoverSkills(dir: string): SkillDefinition[] {
  const root = expandHome(dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];

  const found: SkillDefinition[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name.trim().toLowerCase();
    if (!isSkillId(id)) continue;
    const skill = loadSkillFromPath(id, join(root, entry.name), 'file');
    if (skill) found.push(skill);
  }
  return found;
}

/**
 * Build the full skill registry for a run.
 *
 * Config entries are authoritative: they can add inline skills, point at files,
 * override metadata of discovered skills, or disable one entirely.
 */
export function buildSkillRegistry(
  settings: Record<string, TapplackSkillSettings>,
  workspaceDir: string,
): Record<string, SkillDefinition> {
  const registry: Record<string, SkillDefinition> = {};

  const discoveryDirs = [
    join(homedir(), '.tapplack', 'skills'),
    join(process.cwd(), '.tapplack', 'skills'),
    join(workspaceDir, '.tapplack', 'skills'),
  ];
  for (const dir of discoveryDirs) {
    for (const skill of discoverSkills(dir)) registry[skill.id] = skill;
  }

  for (const [id, setting] of Object.entries(settings)) {
    if (!isSkillId(id)) continue;

    if (setting.enabled === false) {
      delete registry[id];
      continue;
    }

    if (setting.path) {
      const fromPath = loadSkillFromPath(id, setting.path, 'config');
      if (fromPath) {
        registry[id] = {
          ...fromPath,
          ...(setting.name?.trim() ? { name: setting.name.trim() } : {}),
          ...(setting.description?.trim() ? { description: setting.description.trim() } : {}),
        };
        continue;
      }
    }

    const existing = registry[id];
    if (setting.instructions !== undefined || existing) {
      const instructions =
        setting.instructions?.trim() || existing?.instructions || setting.description?.trim() || '';
      if (!instructions) continue;
      registry[id] = {
        id,
        name: setting.name?.trim() || existing?.name || id.replace(/[-_]/g, ' '),
        description:
          setting.description?.trim() ||
          existing?.description ||
          trimText(instructions, MAX_DESCRIPTION_CHARS),
        instructions,
        source: existing?.source ?? 'config',
        ...(existing?.dir ? { dir: existing.dir } : {}),
      };
    }
  }

  return registry;
}

/** Resolve the skills an agent should see, respecting its mode and pins. */
export function skillsForAgent(
  registry: Record<string, SkillDefinition>,
  skillIds: string[],
): SkillDefinition[] {
  return skillIds.map((id) => registry[id]).filter((skill): skill is SkillDefinition => Boolean(skill));
}
