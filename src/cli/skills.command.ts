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
 * `/skills` — inspect the skill registry and bind skills to agents.
 *
 * Mutating subcommands write the global JSON immediately and return `true` so
 * the REPL knows to reload its in-memory config before the next task.
 */

import { stdout } from 'node:process';
import {
  isAgentId,
  isSkillId,
  isSkillMode,
  loadTapplackConfig,
  saveTapplackConfig,
} from '../config/tapplack.config.js';
import type { TapplackGlobalConfig } from '../config/tapplack.config.js';
import { loadCompanyConfig } from '../config/company.config.js';
import type { CompanyConfig, SkillMode } from '../types.js';
import {
  box,
  contentWidth,
  dot,
  keyValueLines,
  paint,
  roleBadge,
  truncateVisible,
} from '../ui/theme.js';

export const SKILL_MODES: readonly SkillMode[] = ['off', 'manual', 'auto'];

export function renderSkills(config: CompanyConfig): string {
  const width = contentWidth(100);
  const registry = Object.values(config.skills).sort((a, b) => a.id.localeCompare(b.id));

  const skillLines: string[] = [];
  if (registry.length === 0) {
    skillLines.push(
      'No skills registered.',
      '',
      'Add a third-party skill by creating:',
      `  ${paint('<skills-dir>/my-skill/SKILL.md', 'bold')}`,
      '  ~/.tapplack/skills/my-skill/SKILL.md      (global)',
      '  ./.tapplack/skills/my-skill/SKILL.md      (project)',
      '  <workspace>/.tapplack/skills/my-skill/SKILL.md',
      '',
      'Or declare one inline:',
      `  ${paint('tapplack config skill add my-skill --instructions "..."', 'bold')}`,
    );
  } else {
    for (const skill of registry) {
      const where = skill.dir ? truncateVisible(skill.dir, Math.max(20, width - 20)) : 'inline config';
      skillLines.push(
        `${paint(skill.id, 'bold', 'cyan')} ${paint(`(${skill.source})`, 'dim')} ${dot()} ${skill.name}`,
      );
      skillLines.push(`  ${skill.description || paint('(no description)', 'dim')}`);
      skillLines.push(`  ${paint('source:', 'dim')} ${where}`);
    }
  }

  const bindingLines: string[] = [];
  for (const role of Object.values(config.roles).sort((a, b) => a.id.localeCompare(b.id))) {
    const mode = role.skillMode ?? 'off';
    if (mode === 'off' && (role.skills?.length ?? 0) === 0) continue;
    const pinned = role.skills?.join(', ') || '(none)';
    bindingLines.push(
      `${roleBadge(role.id)} ${paint(mode, mode === 'auto' ? 'yellow' : 'green')} ${dot()} pinned: ${pinned}`,
    );
  }
  if (bindingLines.length === 0) {
    bindingLines.push(
      'No agent has skills yet.',
      '',
      `Attach one: ${paint('/skills attach assistant my-skill', 'bold')}`,
      `Pick a mode: ${paint('/skills mode assistant manual', 'bold')} ${paint('or', 'dim')} ${paint('auto', 'bold')}`,
    );
  }

  return [
    box('SKILL REGISTRY', skillLines, { width, tone: 'cyan' }),
    '',
    box('AGENT BINDINGS', bindingLines, { width, tone: 'blue' }),
    '',
    paint(
      'manual = pin skills up front (predictable, cheapest). auto = catalogue + use_skill tool (convenient, may cost extra rounds).',
      'dim',
    ),
  ].join('\n');
}

/** Returns true when the config was mutated and the caller should reload. */
export function skillsCommand(args: string[]): boolean {
  const sub = (args[0] ?? '').toLowerCase();

  if (!sub || sub === 'list' || sub === 'show-all') {
    stdout.write(`${renderSkills(loadCompanyConfig())}\n`);
    return false;
  }

  if (sub === 'help' || sub === '--help' || sub === '-h') {
    stdout.write(`${renderSkillsHelp()}\n`);
    return false;
  }

  if (sub === 'show' || sub === 'info') {
    const id = args[1];
    if (!id) throw new Error('Usage: /skills show <id>');
    showSkill(id);
    return false;
  }

  if (sub === 'add') {
    addSkill(args.slice(1));
    return true;
  }

  if (sub === 'remove' || sub === 'rm') {
    removeSkill(args[1]);
    return true;
  }

  if (sub === 'attach') {
    bindSkill(args[1], args[2], true);
    return true;
  }

  if (sub === 'detach') {
    bindSkill(args[1], args[2], false);
    return true;
  }

  if (sub === 'mode') {
    setAgentSkillMode(args[1], args[2]);
    return true;
  }

  throw new Error(
    `Unknown skills command "${sub}". Run \`/skills help\`.`,
  );
}

export function renderSkillsHelp(): string {
  const width = contentWidth(96);
  return box(
    'SKILLS',
    [
      `${paint('/skills', 'bold', 'cyan')}                        list skills and agent bindings`,
      `${paint('/skills show <id>', 'bold', 'cyan')}               print one skill's instructions`,
      `${paint('/skills attach <agent> <id>', 'bold', 'cyan')}     pin a skill to an agent`,
      `${paint('/skills detach <agent> <id>', 'bold', 'cyan')}     remove a pinned skill`,
      `${paint('/skills mode <agent> <mode>', 'bold', 'cyan')}     off | manual | auto`,
      `${paint('/skills add <id> --path <p>', 'bold', 'cyan')}     register a SKILL.md file/dir`,
      `${paint('/skills add <id> --instructions "..."', 'bold', 'cyan')}  register inline`,
      `${paint('/skills remove <id>', 'bold', 'cyan')}              delete a declared skill`,
      '',
      `${paint('manual', 'bold')}  only pinned skills are preloaded — predictable and cheap.`,
      `${paint('auto', 'bold')}    the model sees a catalogue and calls \`use_skill\` on demand.`,
      '        Convenient, but each load is an extra tool round and can cost more tokens.',
      '',
      `Third-party skills are plain Markdown: ${paint('~/.tapplack/skills/<id>/SKILL.md', 'bold')}`,
    ],
    { width, tone: 'cyan' },
  );
}

/* -------------------------------------------------------------------------- */
/* Mutations                                                                  */
/* -------------------------------------------------------------------------- */

export function addSkillFromPath(id: string, path: string): void {
  assertSkillId(id);
  const { config, path: configPath } = loadTapplackConfig();
  const existing = config.skills[id] ?? {};
  config.skills[id] = { ...existing, path, enabled: true };
  saveTapplackConfig(config, configPath);
  stdout.write(`${paint('OK', 'bold', 'brightGreen')} skills.${id}.path = ${path}\n`);
}

export function addInlineSkill(id: string, instructions: string, description?: string): void {
  assertSkillId(id);
  if (!instructions.trim()) throw new Error('Skill instructions cannot be empty');
  const { config, path } = loadTapplackConfig();
  const existing = config.skills[id] ?? {};
  config.skills[id] = {
    ...existing,
    instructions,
    ...(description ? { description } : {}),
    enabled: true,
  };
  saveTapplackConfig(config, path);
  stdout.write(
    `${paint('OK', 'bold', 'brightGreen')} skills.${id}.instructions = ${truncateVisible(
      instructions.replace(/\s+/g, ' '),
      60,
    )}\n`,
  );
}

export function removeSkill(id: string | undefined): void {
  assertSkillId(id);
  const { config, path } = loadTapplackConfig();
  if (!config.skills[id]) throw new Error(`Unknown skill "${id}"`);
  delete config.skills[id];
  for (const [agentId, agent] of Object.entries(config.agents)) {
    if (!agent.skills?.includes(id)) continue;
    agent.skills = agent.skills.filter((skillId) => skillId !== id);
    if (agent.skills.length === 0 && agent.skillMode === 'manual') agent.skillMode = 'off';
    stdout.write(`${paint('  detached', 'dim')} from ${agentId}\n`);
  }
  saveTapplackConfig(config, path);
  stdout.write(`${paint('OK', 'bold', 'brightGreen')} removed skill ${id}\n`);
}

export function bindSkill(
  agentId: string | undefined,
  skillId: string | undefined,
  attach: boolean,
): void {
  assertAgentId(agentId, loadTapplackConfig().config);
  assertSkillId(skillId);

  const { config, path } = loadTapplackConfig();
  const agent = config.agents[agentId];
  if (!agent) throw new Error(`Unknown agent "${agentId}"`);

  const known = knownSkillIds(config);
  if (attach && !known.has(skillId)) {
    throw new Error(
      `Unknown skill "${skillId}". ${known.size > 0 ? `Known: ${[...known].join(', ')}` : 'Add it with /skills add first.'}`,
    );
  }

  const current = new Set(agent.skills ?? []);
  if (attach) current.add(skillId);
  else current.delete(skillId);
  agent.skills = [...current];

  if (attach && (agent.skillMode ?? 'off') === 'off') {
    agent.skillMode = 'manual';
    agent.autoApply = false;
    stdout.write(`${paint('  mode', 'dim')} set to manual (was off)\n`);
  }
  if (!attach && agent.skills.length === 0 && agent.skillMode === 'manual') {
    agent.skillMode = 'off';
  }

  saveTapplackConfig(config, path);
  stdout.write(
    `${paint('OK', 'bold', 'brightGreen')} ${attach ? 'attached' : 'detached'} ${skillId} ${
      attach ? 'to' : 'from'
    } ${agentId} ${dot()} skills = ${agent.skills.join(', ') || '(none)'}\n`,
  );
}

export function setAgentSkillMode(
  agentId: string | undefined,
  modeRaw: string | undefined,
): void {
  assertAgentId(agentId, loadTapplackConfig().config);
  const mode = (modeRaw ?? '').toLowerCase();
  if (!isSkillMode(mode)) throw new Error('Skill mode must be off | manual | auto');

  const { config, path } = loadTapplackConfig();
  const agent = config.agents[agentId];
  if (!agent) throw new Error(`Unknown agent "${agentId}"`);
  agent.skillMode = mode;
  // manual = human-curated pins (actions wait for human apply);
  // auto = agent applies skills itself (auto-apply on).
  if (mode === 'manual') agent.autoApply = false;
  if (mode === 'auto') agent.autoApply = true;

  if (mode === 'manual' && (agent.skills?.length ?? 0) === 0) {
    stdout.write(
      `${paint('hint', 'dim')} no skills pinned yet; use /skills attach ${agentId} <id>\n`,
    );
  }
  if (mode === 'auto') {
    stdout.write(
      `${paint('hint', 'yellow')} auto exposes a catalogue and may spend extra tokens on \`use_skill\` rounds\n`,
    );
  }

  saveTapplackConfig(config, path);
  stdout.write(`${paint('OK', 'bold', 'brightGreen')} agents.${agentId}.skillMode = ${mode}\n`);
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function showSkill(id: string): void {
  if (!isSkillId(id)) throw new Error(`Invalid skill id "${id}"`);
  const config = loadCompanyConfig();
  const skill = config.skills[id];
  if (!skill) {
    throw new Error(
      `Unknown skill "${id}". ${Object.keys(config.skills).length > 0 ? `Known: ${Object.keys(config.skills).join(', ')}` : 'No skills registered.'}`,
    );
  }

  const width = contentWidth(100);
  stdout.write(
    `${box(
      `SKILL ${dot()} ${skill.id}`,
      [
        ...keyValueLines('name', skill.name, width, 11),
        ...keyValueLines('source', skill.source, width, 11),
        ...keyValueLines('dir', skill.dir ?? '(inline)', width, 11),
        ...keyValueLines('description', skill.description, width, 11),
        '',
        skill.instructions,
      ],
      { width, tone: 'cyan' },
    )}\n`,
  );
}

function addSkill(args: string[]): void {
  const parsed = parseFlags(args);
  const id = parsed.positional[0];
  if (!id) {
    throw new Error(
      'Usage: /skills add <id> --path <file-or-dir> | --instructions "..." [--description "..."]',
    );
  }
  const path = parsed.flags['path'];
  const instructions = parsed.flags['instructions'];
  const description = parsed.flags['description'];

  if (!path && !instructions) {
    throw new Error('Provide --path <file-or-dir> or --instructions "..."');
  }
  if (path) addSkillFromPath(id, path);
  if (instructions) addInlineSkill(id, instructions, description);
}

function parseFlags(args: string[]): {
  positional: string[];
  flags: Record<string, string>;
} {
  const positional: string[] = [];
  const flags: Record<string, string> = {};

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = '';
      continue;
    }
    flags[key] = next;
    i += 1;
  }

  return { positional, flags };
}

function knownSkillIds(config: TapplackGlobalConfig): Set<string> {
  const ids = new Set(Object.keys(config.skills));
  for (const id of Object.keys(loadCompanyConfig().skills)) ids.add(id);
  return ids;
}

function assertSkillId(id: string | undefined): asserts id is string {
  if (!id || !isSkillId(id)) {
    throw new Error(
      `Invalid skill id "${id ?? ''}". Use lowercase letters, numbers, "_" or "-", starting with a letter.`,
    );
  }
}

function assertAgentId(
  id: string | undefined,
  config: TapplackGlobalConfig,
): asserts id is string {
  if (!id || !isAgentId(id) || !config.agents[id]) {
    throw new Error(
      `Unknown agent "${id ?? ''}". Agents: ${Object.keys(config.agents).join(', ')}`,
    );
  }
}
