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
 * Global Tapplack Agent configuration.
 *
 * The JSON file is the primary source of settings; environment variables are
 * optional overrides layered on top by `env.ts`. The file lives outside any
 * project so a single `tapplack` install can be used from any workspace.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type {
  AgentMode,
  FeatureSettings,
  ProviderId,
  RoleId,
  RuntimeConfig,
  SkillMode,
  ToolName,
} from '../types.js';

export const TAPPLACK_CONFIG_ENV = 'TAPPLACK_CONFIG';
export const TAPPLACK_CONFIG_FILENAME = 'config.json';
export const TAPPLACK_HOME_DIRNAME = '.tapplack';

export const PROVIDER_IDS = [
  'gemini',
  'anthropic',
  'openai',
  'groq',
  'openrouter',
  'together',
  'mistral',
  'deepseek',
  'ollama',
] as const satisfies readonly ProviderId[];

export const TOOL_NAMES = [
  'read_file',
  'write_file',
  'delete_file',
  'rename_file',
  'list_dir',
  'run_command',
  'web_search',
  'web_fetch',
] as const satisfies readonly ToolName[];

/** Built-in agents get rich default prompts from `roles.prompt.ts`. */
export const BUILT_IN_AGENT_IDS = [
  'assistant',
  'ceo',
  'researcher',
  'cto',
  'senior_engineer',
  'qa_reviewer',
] as const;

/** Kept for command help and backwards compatibility. */
export const ROLE_IDS = BUILT_IN_AGENT_IDS;

export const DEFAULT_WORKFLOW_ORDER: readonly RoleId[] = [
  'ceo',
  'cto',
  'senior_engineer',
  'qa_reviewer',
];

const LOG_LEVELS: RuntimeConfig['logLevel'][] = ['debug', 'info', 'warn', 'error', 'silent'];

export interface TapplackProviderSettings {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface TapplackAgentSettings {
  title?: string;
  division?: string;
  provider?: ProviderId;
  model?: string;
  fallback?: ProviderId[];
  temperature?: number;
  maxTokens?: number;
  tools?: ToolName[];
  reportsTo?: string | null;
  prompt?: string;
  rules?: string;
  outputContract?: string;
  enabled?: boolean;
  contextBudget?: number;
  tokenBudget?: number;
  /** Skill ids to preload (manual) or pin (auto). */
  skills?: string[];
  /** `off` | `manual` | `auto`. */
  skillMode?: SkillMode;
  /** Character budget for preloaded skill instructions. */
  skillBudget?: number;
  /**
   * Whether this agent may auto-apply its own actions (tool side effects such
   * as `write_file` / `run_command`) autonomously. `false` = every action must
   * be applied by a human first; `true` = the agent applies itself.
   */
  autoApply?: boolean;
}

/**
 * One third-party or inline skill.
 *
 * A skill can be declared inline (`instructions`), pointed at a file/directory
 * (`path`, resolved by the loader), or discovered from a skills directory.
 */
export interface TapplackSkillSettings {
  name?: string;
  description?: string;
  instructions?: string;
  /** Path to a `SKILL.md` file or a directory containing one. */
  path?: string;
  enabled?: boolean;
}

/** Normalized feature settings. The JSON accepts a partial object. */
export type TapplackFeatureSettings = FeatureSettings;

/** @deprecated use {@link TapplackAgentSettings}. */
export type TapplackRoleSettings = TapplackAgentSettings;

export interface TapplackGlobalConfig {
  version: number;
  /** `single` is the default; `multi` must be enabled explicitly. */
  mode: AgentMode;
  /** Agent used in single mode. */
  singleAgent: RoleId;
  /** Optional synthesis agent at the end of a multi-agent run. */
  finalAgent: RoleId | null;
  company: {
    name: string;
    tagline: string;
    mission: string;
  };
  defaultProvider: ProviderId;
  runtime: RuntimeConfig;
  providers: Record<string, TapplackProviderSettings>;
  /** Arbitrary agent definitions. Ids are not restricted to built-ins. */
  agents: Record<string, TapplackAgentSettings>;
  /** Named skill registry (inline, file-backed, or discovered). */
  skills: Record<string, TapplackSkillSettings>;
  /** Order of the multi-agent pipeline. */
  workflowOrder: RoleId[];
  /** v0.2026.2 capabilities. */
  features: TapplackFeatureSettings;
}

export interface LoadedTapplackConfig {
  path: string;
  config: TapplackGlobalConfig;
  created: boolean;
  mtimeMs: number;
}

export class ConfigError extends Error {
  readonly path: string;

  constructor(message: string, path: string) {
    super(message);
    this.name = 'ConfigError';
    this.path = path;
  }
}

const MISSION =
  'Turn a product vision into a reviewed, runnable artifact with a single agent by default, ' +
  'and a configurable multi-agent pipeline when one is explicitly enabled, spending the fewest ' +
  'tokens that still produce verifiable output.';

/** Default template written on first run. No secrets are included. */
export function createDefaultConfig(): TapplackGlobalConfig {
  return {
    version: 1,
    mode: 'single',
    singleAgent: 'assistant',
    finalAgent: 'ceo',
    company: {
      name: 'Tapplack Agent',
      tagline: 'Autonomous software delivery, orchestrated from your terminal.',
      mission: MISSION,
    },
    defaultProvider: 'gemini',
    runtime: {
      requestTimeoutMs: 120_000,
      retryAttempts: 2,
      retryBaseDelayMs: 1_200,
      retryMaxDelayMs: 20_000,
      maxToolRounds: 8,
      maxAgentCallsPerRun: 24,
      logLevel: 'info',
      workspaceDir: './workspace',
      runsDir: './runs',
      allowNetworkTools: false,
      maxTaskRetries: 3,
      errorLogsDir: '',
    },
    providers: {
      gemini: { apiKey: '', model: 'gemini-2.5-flash' },
      anthropic: { apiKey: '', model: 'claude-sonnet-5-5' },
      openai: {
        apiKey: '',
        model: 'gpt-4.1-mini',
        baseUrl: 'https://api.openai.com/v1',
      },
      groq: {
        apiKey: '',
        model: 'llama-3.3-70b-versatile',
        baseUrl: 'https://api.groq.com/openai/v1',
      },
      openrouter: {
        apiKey: '',
        model: 'meta-llama/llama-3.3-70b-instruct:free',
        baseUrl: 'https://openrouter.ai/api/v1',
      },
      together: {
        apiKey: '',
        model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
        baseUrl: 'https://api.together.xyz/v1',
      },
      mistral: {
        apiKey: '',
        model: 'mistral-small-latest',
        baseUrl: 'https://api.mistral.ai/v1',
      },
      deepseek: {
        apiKey: '',
        model: 'deepseek-chat',
        baseUrl: 'https://api.deepseek.com/v1',
      },
      ollama: {
        model: 'qwen2.5:7b-instruct',
        baseUrl: 'http://localhost:11434/v1',
      },
    },
    agents: {
      assistant: {
        title: 'Tapplack Assistant',
        division: 'General',
        provider: 'gemini',
        fallback: ['anthropic', 'openrouter', 'groq', 'ollama'],
        temperature: 0.2,
        maxTokens: 8192,
        tools: [
          'read_file',
          'write_file',
          'delete_file',
          'rename_file',
          'list_dir',
          'run_command',
          'web_search',
          'web_fetch',
        ],
        reportsTo: null,
        skills: [],
        skillMode: 'off',
      },
      ceo: {
        title: 'Chief Executive Officer',
        division: 'Executive',
        provider: 'gemini',
        fallback: ['anthropic', 'groq', 'openrouter'],
        temperature: 0.3,
        maxTokens: 4096,
        tools: [],
        reportsTo: null,
      },
      researcher: {
        title: 'Market & Tech Researcher',
        division: 'Research',
        provider: 'gemini',
        fallback: ['openrouter', 'groq', 'mistral'],
        temperature: 0.4,
        maxTokens: 4096,
        tools: [
          'read_file',
          'write_file',
          'delete_file',
          'rename_file',
          'list_dir',
          'web_search',
          'web_fetch',
        ],
        reportsTo: 'ceo',
      },
      cto: {
        title: 'Chief Technology Officer',
        division: 'Engineering',
        provider: 'anthropic',
        fallback: ['gemini', 'openrouter', 'groq'],
        temperature: 0.2,
        maxTokens: 6144,
        tools: ['read_file', 'list_dir'],
        reportsTo: 'ceo',
      },
      senior_engineer: {
        title: 'Senior Engineer',
        division: 'Engineering',
        provider: 'groq',
        fallback: ['openrouter', 'deepseek', 'together', 'ollama'],
        temperature: 0.15,
        maxTokens: 8192,
        tools: [
          'read_file',
          'write_file',
          'delete_file',
          'rename_file',
          'list_dir',
          'run_command',
          'web_search',
          'web_fetch',
        ],
        reportsTo: 'cto',
      },
      qa_reviewer: {
        title: 'QA Reviewer',
        division: 'Quality',
        provider: 'openrouter',
        fallback: ['groq', 'gemini', 'mistral'],
        temperature: 0.1,
        maxTokens: 4096,
        tools: ['read_file', 'list_dir', 'run_command'],
        reportsTo: 'cto',
      },
    },
    skills: {},
    workflowOrder: [...DEFAULT_WORKFLOW_ORDER],
    features: {
      learning: {
        enabled: true,
        maxEntries: 40,
        maxAgeDays: 30,
        contextChars: 2_000,
      },
      skillCreation: {
        enabled: false,
        verify: true,
        dedupe: true,
      },
      delegation: {
        enabled: false,
        maxDepth: 1,
        maxCalls: 4,
        skipSimple: true,
      },
      intervention: {
        enabled: true,
        maxQuestions: 2,
        maxOptions: 4,
        timeoutMs: 7_000,
        defaultAnswer: 'Continue with the safest default.',
      },
      independentVerification: true,
    },
  };
}

/** Expand a leading `~` and make the path absolute. */
export function expandHome(path: string): string {
  const trimmed = path.trim();
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return resolve(homedir(), trimmed.slice(2));
  }
  return resolve(trimmed);
}

/** `~/.tapplack/config.json`, or `$TAPPLACK_CONFIG` when set. */
export function getTapplackConfigPath(): string {
  const override = process.env[TAPPLACK_CONFIG_ENV]?.trim();
  return override && override.length > 0
    ? expandHome(override)
    : join(homedir(), TAPPLACK_HOME_DIRNAME, TAPPLACK_CONFIG_FILENAME);
}

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value);
}

/** Agent ids are config-defined; only the shape is enforced. */
export function isAgentId(value: unknown): value is RoleId {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
}

/** @deprecated use {@link isAgentId}. */
export const isRoleId = isAgentId;

export function isToolName(value: unknown): value is ToolName {
  return typeof value === 'string' && (TOOL_NAMES as readonly string[]).includes(value);
}

export function isAgentMode(value: unknown): value is AgentMode {
  return value === 'single' || value === 'multi';
}

/** Skill ids follow the same shape as agent ids. */
export function isSkillId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
}

export function isSkillMode(value: unknown): value is SkillMode {
  return value === 'off' || value === 'manual' || value === 'auto';
}

/** Env-var prefix for a config-defined agent (`ROLE_SENIOR_ENGINEER`). */
export function agentEnvPrefix(id: string): string {
  return `ROLE_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

export function isLogLevel(value: unknown): value is RuntimeConfig['logLevel'] {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value);
}

let cache: { path: string; mtimeMs: number; config: TapplackGlobalConfig } | null = null;
let envCache: { path: string; mtimeMs: number; values: Map<string, string> } | null = null;

/**
 * Load (and, by default, create) the global JSON config.
 *
 * Pass `fresh: true` after writing/editing the file to bypass the in-process
 * cache. Invalid JSON is never silently replaced.
 */
export function loadTapplackConfig(options: { create?: boolean; fresh?: boolean } = {}): LoadedTapplackConfig {
  const path = getTapplackConfigPath();
  const create = options.create !== false;

  if (!existsSync(path)) {
    if (!create) {
      throw new ConfigError(`Tapplack config not found at ${path}`, path);
    }
    writeConfigFile(path, createDefaultConfig());
    const loaded = readConfig(path);
    cache = { path, mtimeMs: loaded.mtimeMs, config: loaded.config };
    envCache = null;
    return { ...loaded, created: true };
  }

  const stat = statSync(path);
  if (!options.fresh && cache && cache.path === path && cache.mtimeMs === stat.mtimeMs) {
    return { path, config: cache.config, created: false, mtimeMs: cache.mtimeMs };
  }

  const loaded = readConfig(path, stat.mtimeMs);
  cache = { path, mtimeMs: loaded.mtimeMs, config: loaded.config };
  envCache = null;
  return { ...loaded, created: false };
}

/** Save the full config atomically with restrictive permissions on POSIX. */
export function saveTapplackConfig(config: TapplackGlobalConfig, path = getTapplackConfigPath()): void {
  writeConfigFile(path, normalizeConfig(config));
  const stat = statSync(path);
  cache = { path, mtimeMs: stat.mtimeMs, config: normalizeConfig(config) };
  envCache = null;
}

/** Replace the file with a clean default template (used by `config init --force`). */
export function resetTapplackConfig(path = getTapplackConfigPath()): void {
  saveTapplackConfig(createDefaultConfig(), path);
}

/**
 * Look up an env-style key (`GEMINI_API_KEY`, `ROLE_CEO_PROVIDER`, …) from the
 * global JSON config. Returns `undefined` when the value is absent/empty.
 */
export function getTapplackEnvValue(key: string): string | undefined {
  const loaded = loadTapplackConfig();
  if (
    !envCache ||
    envCache.path !== loaded.path ||
    envCache.mtimeMs !== loaded.mtimeMs
  ) {
    envCache = {
      path: loaded.path,
      mtimeMs: loaded.mtimeMs,
      values: buildEnvMap(loaded.config),
    };
  }
  return envCache.values.get(key);
}

function buildEnvMap(config: TapplackGlobalConfig): Map<string, string> {
  const values = new Map<string, string>();
  const set = (key: string, value: string | undefined): void => {
    const trimmed = value?.trim();
    if (trimmed) values.set(key, trimmed);
  };

  set('COMPANY_NAME', config.company.name);
  set('COMPANY_TAGLINE', config.company.tagline);
  set('COMPANY_MISSION', config.company.mission);
  set('TAPPLACK_MODE', config.mode);
  set('TAPPLACK_SINGLE_AGENT', config.singleAgent);
  set('TAPPLACK_FINAL_AGENT', config.finalAgent ?? '');
  set('TAPPLACK_WORKFLOW_ORDER', config.workflowOrder.join(','));

  const runtime = config.runtime;
  set('REQUEST_TIMEOUT_MS', String(runtime.requestTimeoutMs));
  set('RETRY_ATTEMPTS', String(runtime.retryAttempts));
  set('RETRY_BASE_DELAY_MS', String(runtime.retryBaseDelayMs));
  set('RETRY_MAX_DELAY_MS', String(runtime.retryMaxDelayMs));
  set('MAX_TOOL_ROUNDS', String(runtime.maxToolRounds));
  set('MAX_AGENT_CALLS_PER_RUN', String(runtime.maxAgentCallsPerRun));
  set('LOG_LEVEL', runtime.logLevel);
  set('DEFAULT_WORKSPACE', runtime.workspaceDir);
  set('DEFAULT_RUNS_DIR', runtime.runsDir);
  set('ALLOW_NETWORK_TOOLS', runtime.allowNetworkTools ? '1' : '0');

  for (const [id, provider] of Object.entries(config.providers)) {
    const prefix = id.toUpperCase();
    set(`${prefix}_API_KEY`, provider.apiKey);
    set(`${prefix}_MODEL`, provider.model);
    set(`${prefix}_BASE_URL`, provider.baseUrl);
  }

  for (const [id, role] of Object.entries(config.agents)) {
    const prefix = agentEnvPrefix(id);
    set(`${prefix}_PROVIDER`, role.provider);
    set(`${prefix}_MODEL`, role.model);
    set(`${prefix}_FALLBACK`, role.fallback?.join(','));
    set(`${prefix}_SKILLS`, role.skills?.join(','));
    set(`${prefix}_SKILL_MODE`, role.skillMode);
    set(`${prefix}_AUTO_APPLY`, role.autoApply === true ? '1' : '0');
  }

  return values;
}

function readConfig(path: string, knownMtime?: number): { path: string; config: TapplackGlobalConfig; mtimeMs: number } {
  let raw: unknown;
  try {
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Invalid JSON in ${path}: ${detail}`, path);
  }

  if (!isRecord(raw)) {
    throw new ConfigError(`Config root in ${path} must be a JSON object`, path);
  }

  const mtimeMs = knownMtime ?? statSync(path).mtimeMs;
  return { path, config: normalizeConfig(raw), mtimeMs };
}

function writeConfigFile(path: string, config: TapplackGlobalConfig): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${process.pid}.tmp`;
  const body = `${JSON.stringify(normalizeConfig(config), null, 2)}\n`;
  writeFileSync(tempPath, body, { encoding: 'utf8', mode: 0o600 });
  renameSync(tempPath, path);
}

function normalizeConfig(raw: unknown): TapplackGlobalConfig {
  const defaults = createDefaultConfig();
  const root = isRecord(raw) ? raw : {};
  const company = isRecord(root['company']) ? root['company'] : {};
  const runtime = isRecord(root['runtime']) ? root['runtime'] : {};
  const providers = isRecord(root['providers']) ? root['providers'] : {};
  // `agents` is the current key; `roles` is accepted for older configs.
  const incomingAgents = isRecord(root['agents'])
    ? root['agents']
    : isRecord(root['roles'])
      ? root['roles']
      : {};

  const normalizedProviders: Record<string, TapplackProviderSettings> = { ...defaults.providers };
  for (const id of PROVIDER_IDS) {
    const base = defaults.providers[id] ?? {};
    const incoming = isRecord(providers[id]) ? providers[id] : {};
    const merged: TapplackProviderSettings = { ...base };
    if (typeof incoming['apiKey'] === 'string') merged.apiKey = incoming['apiKey'].trim();
    if (typeof incoming['model'] === 'string') merged.model = incoming['model'].trim();
    if (typeof incoming['baseUrl'] === 'string') merged.baseUrl = incoming['baseUrl'].trim();
    normalizedProviders[id] = merged;
  }

  const defaultProvider = isProviderId(root['defaultProvider'])
    ? root['defaultProvider']
    : defaults.defaultProvider;

  const normalizedAgents: Record<string, TapplackAgentSettings> = {};
  for (const id of BUILT_IN_AGENT_IDS) {
    normalizedAgents[id] = { ...defaults.agents[id] };
  }
  for (const [id, incomingRaw] of Object.entries(incomingAgents)) {
    if (!isAgentId(id)) continue;
    const incoming = isRecord(incomingRaw) ? incomingRaw : {};
    const base = normalizedAgents[id] ?? {};
    normalizedAgents[id] = normalizeAgentSettings(id, base, incoming, defaultProvider);
  }

  const incomingSkills = isRecord(root['skills']) ? root['skills'] : {};
  const normalizedSkills: Record<string, TapplackSkillSettings> = {};
  for (const [id, skillRaw] of Object.entries(incomingSkills)) {
    if (!isSkillId(id)) continue;
    const incoming = isRecord(skillRaw) ? skillRaw : {};
    const skill: TapplackSkillSettings = {};
    if (typeof incoming['name'] === 'string' && incoming['name'].trim()) {
      skill.name = incoming['name'].trim();
    }
    if (typeof incoming['description'] === 'string') {
      skill.description = incoming['description'].trim();
    }
    if (typeof incoming['instructions'] === 'string') {
      skill.instructions = incoming['instructions'];
    }
    if (typeof incoming['path'] === 'string' && incoming['path'].trim()) {
      skill.path = incoming['path'].trim();
    }
    if (typeof incoming['enabled'] === 'boolean') skill.enabled = incoming['enabled'];
    normalizedSkills[id] = skill;
  }

  const agentIds = new Set(Object.keys(normalizedAgents));
  const rawOrder = Array.isArray(root['workflowOrder'])
    ? root['workflowOrder'].filter((id): id is string => typeof id === 'string' && agentIds.has(id))
    : [];
  const fallbackOrder = DEFAULT_WORKFLOW_ORDER.filter((id) => agentIds.has(id));
  const workflowOrder = [...new Set(rawOrder.length > 0 ? rawOrder : fallbackOrder)];

  const mode: AgentMode = isAgentMode(root['mode']) ? root['mode'] : defaults.mode;
  const rawSingle = typeof root['singleAgent'] === 'string' ? root['singleAgent'] : undefined;
  const singleAgent =
    rawSingle && agentIds.has(rawSingle)
      ? rawSingle
      : agentIds.has(defaults.singleAgent)
        ? defaults.singleAgent
        : (Object.keys(normalizedAgents)[0] ?? 'assistant');

  const rawFinal = root['finalAgent'];
  const finalAgent: RoleId | null =
    rawFinal === null
      ? null
      : typeof rawFinal === 'string' && agentIds.has(rawFinal)
        ? rawFinal
        : defaults.finalAgent && agentIds.has(defaults.finalAgent)
          ? defaults.finalAgent
          : null;

  const featureInput = isRecord(root['features']) ? root['features'] : {};
  const df = defaults.features ?? {};
  const learningIn = isRecord(featureInput['learning']) ? featureInput['learning'] : {};
  const creationIn = isRecord(featureInput['skillCreation']) ? featureInput['skillCreation'] : {};
  const delegationIn = isRecord(featureInput['delegation']) ? featureInput['delegation'] : {};
  const interventionIn = isRecord(featureInput['intervention']) ? featureInput['intervention'] : {};
  const features: TapplackFeatureSettings = {
    learning: {
      enabled: boolOr(learningIn['enabled'], df.learning?.enabled ?? true),
      maxEntries: Math.max(
        1,
        Math.round(nonNegativeNumber(learningIn['maxEntries'], df.learning?.maxEntries ?? 40)),
      ),
      maxAgeDays: Math.max(
        1,
        Math.round(nonNegativeNumber(learningIn['maxAgeDays'], df.learning?.maxAgeDays ?? 30)),
      ),
      contextChars: Math.max(
        0,
        Math.round(nonNegativeNumber(learningIn['contextChars'], df.learning?.contextChars ?? 2000)),
      ),
      path:
        typeof learningIn['path'] === 'string' && learningIn['path'].trim()
          ? learningIn['path'].trim()
          : undefined,
    },
    skillCreation: {
      enabled: boolOr(creationIn['enabled'], df.skillCreation?.enabled ?? false),
      verify: boolOr(creationIn['verify'], df.skillCreation?.verify ?? true),
      dedupe: boolOr(creationIn['dedupe'], df.skillCreation?.dedupe ?? true),
    },
    delegation: {
      enabled: boolOr(delegationIn['enabled'], df.delegation?.enabled ?? false),
      maxDepth: Math.max(
        0,
        Math.min(3, Math.round(nonNegativeNumber(delegationIn['maxDepth'], df.delegation?.maxDepth ?? 1))),
      ),
      maxCalls: Math.max(
        1,
        Math.round(nonNegativeNumber(delegationIn['maxCalls'], df.delegation?.maxCalls ?? 4)),
      ),
      skipSimple: boolOr(delegationIn['skipSimple'], df.delegation?.skipSimple ?? true),
    },
    intervention: {
      enabled: boolOr(interventionIn['enabled'], df.intervention?.enabled ?? true),
      maxQuestions: Math.max(
        0,
        Math.round(nonNegativeNumber(interventionIn['maxQuestions'], df.intervention?.maxQuestions ?? 2)),
      ),
      maxOptions: Math.max(
        2,
        Math.min(6, Math.round(nonNegativeNumber(interventionIn['maxOptions'], df.intervention?.maxOptions ?? 4))),
      ),
      timeoutMs: Math.max(
        0,
        Math.round(nonNegativeNumber(interventionIn['timeoutMs'], df.intervention?.timeoutMs ?? 7000)),
      ),
      defaultAnswer: stringOr(interventionIn['defaultAnswer'], df.intervention?.defaultAnswer ?? ''),
    },
    independentVerification: boolOr(
      featureInput['independentVerification'],
      df.independentVerification ?? true,
    ),
  };

  return {
    version:
      typeof root['version'] === 'number' && Number.isFinite(root['version'])
        ? root['version']
        : defaults.version,
    mode,
    singleAgent,
    finalAgent,
    company: {
      name: stringOr(company['name'], defaults.company.name),
      tagline: stringOr(company['tagline'], defaults.company.tagline),
      mission: stringOr(company['mission'], defaults.company.mission),
    },
    defaultProvider,
    runtime: {
      requestTimeoutMs: positiveNumber(runtime['requestTimeoutMs'], defaults.runtime.requestTimeoutMs),
      retryAttempts: positiveNumber(runtime['retryAttempts'], defaults.runtime.retryAttempts),
      retryBaseDelayMs: positiveNumber(runtime['retryBaseDelayMs'], defaults.runtime.retryBaseDelayMs),
      retryMaxDelayMs: positiveNumber(runtime['retryMaxDelayMs'], defaults.runtime.retryMaxDelayMs),
      maxToolRounds: positiveNumber(runtime['maxToolRounds'], defaults.runtime.maxToolRounds),
      maxAgentCallsPerRun: positiveNumber(
        runtime['maxAgentCallsPerRun'],
        defaults.runtime.maxAgentCallsPerRun,
      ),
      logLevel: isLogLevel(runtime['logLevel']) ? runtime['logLevel'] : defaults.runtime.logLevel,
      workspaceDir: stringOr(runtime['workspaceDir'], defaults.runtime.workspaceDir),
      runsDir: stringOr(runtime['runsDir'], defaults.runtime.runsDir),
      allowNetworkTools:
        typeof runtime['allowNetworkTools'] === 'boolean'
          ? runtime['allowNetworkTools']
          : defaults.runtime.allowNetworkTools,
      maxTaskRetries: positiveNumber(runtime['maxTaskRetries'], defaults.runtime.maxTaskRetries),
      errorLogsDir:
        typeof runtime['errorLogsDir'] === 'string' && runtime['errorLogsDir'].length > 0
          ? runtime['errorLogsDir']
          : defaults.runtime.errorLogsDir,
    },
    providers: normalizedProviders,
    agents: normalizedAgents,
    skills: normalizedSkills,
    workflowOrder,
    features,
  };
}

function normalizeAgentSettings(
  id: string,
  base: TapplackAgentSettings,
  incoming: Record<string, unknown>,
  defaultProvider: ProviderId,
): TapplackAgentSettings {
  const merged: TapplackAgentSettings = { ...base };

  if (typeof incoming['title'] === 'string' && incoming['title'].trim()) {
    merged.title = incoming['title'].trim();
  }
  if (typeof incoming['division'] === 'string' && incoming['division'].trim()) {
    merged.division = incoming['division'].trim();
  }
  if (isProviderId(incoming['provider'])) merged.provider = incoming['provider'];
  if (typeof incoming['model'] === 'string') merged.model = incoming['model'].trim();
  if (Array.isArray(incoming['fallback'])) {
    merged.fallback = incoming['fallback'].filter(isProviderId);
  }
  if (typeof incoming['temperature'] === 'number' && Number.isFinite(incoming['temperature'])) {
    merged.temperature = Math.max(0, Math.min(2, incoming['temperature']));
  }
  if (
    typeof incoming['maxTokens'] === 'number' &&
    Number.isFinite(incoming['maxTokens']) &&
    incoming['maxTokens'] > 0
  ) {
    merged.maxTokens = Math.round(incoming['maxTokens']);
  }
  if (Array.isArray(incoming['tools'])) {
    merged.tools = incoming['tools'].filter(isToolName);
  }
  if ('reportsTo' in incoming) {
    if (incoming['reportsTo'] === null) merged.reportsTo = null;
    else if (typeof incoming['reportsTo'] === 'string' && incoming['reportsTo'].trim()) {
      merged.reportsTo = incoming['reportsTo'].trim();
    }
  }
  if (typeof incoming['prompt'] === 'string') {
    merged.prompt = incoming['prompt'].trim() || undefined;
  }
  if (typeof incoming['rules'] === 'string') {
    merged.rules = incoming['rules'].trim() || undefined;
  }
  if (typeof incoming['outputContract'] === 'string') {
    merged.outputContract = incoming['outputContract'].trim() || undefined;
  }
  if (typeof incoming['enabled'] === 'boolean') merged.enabled = incoming['enabled'];
  if (
    typeof incoming['contextBudget'] === 'number' &&
    Number.isFinite(incoming['contextBudget']) &&
    incoming['contextBudget'] > 0
  ) {
    merged.contextBudget = Math.round(incoming['contextBudget']);
  }
  if (
    typeof incoming['tokenBudget'] === 'number' &&
    Number.isFinite(incoming['tokenBudget']) &&
    incoming['tokenBudget'] > 0
  ) {
    merged.tokenBudget = Math.round(incoming['tokenBudget']);
  }
  if (Array.isArray(incoming['skills'])) {
    merged.skills = [
      ...new Set(
        incoming['skills']
          .filter((value): value is string => typeof value === 'string')
          .map((value) => value.trim().toLowerCase())
          .filter(isSkillId),
      ),
    ];
  }
  if (isSkillMode(incoming['skillMode'])) merged.skillMode = incoming['skillMode'];
  if (typeof incoming['autoApply'] === 'boolean') merged.autoApply = incoming['autoApply'];
  if (
    typeof incoming['skillBudget'] === 'number' &&
    Number.isFinite(incoming['skillBudget']) &&
    incoming['skillBudget'] > 0
  ) {
    merged.skillBudget = Math.round(incoming['skillBudget']);
  }

  // Unknown agents get safe defaults; tools stay empty unless explicitly granted.
  if (!merged.title) merged.title = id;
  if (!merged.division) merged.division = 'General';
  if (!merged.provider) merged.provider = defaultProvider;
  if (!merged.fallback) merged.fallback = [];
  if (merged.temperature === undefined) merged.temperature = 0.2;
  if (merged.maxTokens === undefined) merged.maxTokens = 4096;
  if (!merged.tools) merged.tools = [];
  if (merged.reportsTo === undefined) merged.reportsTo = null;
  if (!merged.skills) merged.skills = [];
  if (!merged.skillMode) merged.skillMode = 'off';
  if (merged.autoApply === undefined) merged.autoApply = true;

  return merged;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/* -------------------------------------------------------------------------- */
/* Path and display helpers                                                   */
/* -------------------------------------------------------------------------- */

/** Read a dotted path (`roles.ceo.provider`) from a plain object. */
export function getConfigAtPath(config: unknown, path: string): unknown {
  const parts = path.split('.').filter(Boolean);
  let current: unknown = config;
  for (const part of parts) {
    if (!isRecord(current) || !(part in current)) return undefined;
    current = current[part];
  }
  return current;
}

/** Write a dotted path into a plain object, throwing on unknown segments. */
export function setConfigAtPath(config: unknown, path: string, value: unknown): void {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) throw new Error('Config key is empty');

  let current: unknown = config;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!part) throw new Error(`Invalid config key: ${path}`);
    if (!isRecord(current) || !(part in current)) {
      throw new Error(`Unknown config key: ${path}`);
    }
    current = current[part];
  }

  const leaf = parts[parts.length - 1];
  if (!leaf || !isRecord(current)) {
    throw new Error(`Unknown config key: ${path}`);
  }
  current[leaf] = value;
}

export function isSecretPath(path: string): boolean {
  return /(^|\.)(apiKey|key|token|secret|password)$/i.test(path);
}

/** Mask a secret for terminal display; never echoes the full value. */
export function maskSecret(value: string | undefined): string {
  if (!value || value.trim().length === 0) return '(not set)';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 3)}...${value.slice(-4)}`;
}

/** Deep-clone the config with secrets replaced by a masked representation. */
export function maskConfigSecrets(config: TapplackGlobalConfig): TapplackGlobalConfig {
  const clone = JSON.parse(JSON.stringify(config)) as TapplackGlobalConfig;
  for (const provider of Object.values(clone.providers)) {
    if (provider.apiKey) provider.apiKey = maskSecret(provider.apiKey);
  }
  return clone;
}
