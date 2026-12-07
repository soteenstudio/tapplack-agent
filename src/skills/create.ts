/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/** Autonomous skill creation with verification and deduplication. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillCreationSettings, SkillDefinition } from '../types.js';
import { loadSkillFromPath, parseSkillDocument } from './index.js';

export interface CreateSkillInput {
  name: string;
  description: string;
  instructions: string;
}

export interface CreateSkillResult {
  ok: boolean;
  id?: string;
  message: string;
  skill?: SkillDefinition;
}

export function skillId(name: string): string {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return id || 'learned-skill';
}

function fingerprint(text: string): string {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  let value = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    value ^= normalized.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
}

function documentFor(input: CreateSkillInput): string {
  return [
    '---',
    `name: ${input.name}`,
    `description: ${input.description}`,
    '---',
    '',
    `# ${input.name}`,
    '',
    input.instructions.trim(),
    '',
  ].join('\n');
}

/**
 * Write a new skill under `<skillsDir>/<id>/SKILL.md`.
 *
 * The draft is parsed before writing, re-read and parsed again after writing,
 * and compared against the existing registry so a narrow case cannot become a
 * duplicate "rule". Nothing is registered unless verification succeeds.
 */
export function createSkill(
  input: CreateSkillInput,
  registry: Record<string, SkillDefinition>,
  skillsDir: string,
  settings: SkillCreationSettings,
): CreateSkillResult {
  if (!settings.enabled) {
    return { ok: false, message: 'Skill creation is disabled in configuration.' };
  }

  const name = input.name.trim().slice(0, 80);
  const description = input.description.trim().slice(0, 280);
  const instructions = input.instructions.trim();
  if (!name || !description || instructions.length < 20) {
    return {
      ok: false,
      message: 'A skill needs a name, a description, and instructions of at least 20 characters.',
    };
  }

  const id = skillId(name);
  const body = documentFor({ name, description, instructions });
  const draft = parseSkillDocument(body);
  if (!draft.name || !draft.description || !draft.body.trim()) {
    return { ok: false, message: 'Draft skill failed validation before writing.' };
  }

  if (settings.dedupe) {
    const stamp = fingerprint(`${draft.name}|${draft.description}|${draft.body}`);
    const duplicate = Object.values(registry).some((skill) => {
      const other = fingerprint(`${skill.name}|${skill.description}|${skill.instructions}`);
      return other === stamp || skill.id === id;
    });
    if (duplicate) {
      return { ok: false, message: `A skill with id "${id}" or identical content already exists.` };
    }
  }

  const file = join(skillsDir, id, 'SKILL.md');
  if (existsSync(file)) {
    return { ok: false, message: `Skill file already exists: ${file}` };
  }

  mkdirSync(join(skillsDir, id), { recursive: true, mode: 0o700 });
  writeFileSync(file, body, { encoding: 'utf8', mode: 0o600 });

  if (settings.verify) {
    const reloaded = loadSkillFromPath(id, file, 'file');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const reparsed = parseSkillDocument(text);
    if (!reloaded || !reparsed.body.trim() || reparsed.body.trim() !== draft.body.trim()) {
      return { ok: false, message: 'Skill failed verification after writing and was not registered.' };
    }
    return {
      ok: true,
      id,
      message: `Skill "${name}" created and verified at ${file}.`,
      skill: reloaded,
    };
  }

  return { ok: true, id, message: `Skill "${name}" created at ${file}.` };
}
