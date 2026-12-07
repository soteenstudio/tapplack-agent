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
 * Code-level defaults for the Tapplack Agent workflow.
 *
 * Defaults are single-agent; a multi-agent pipeline is opt-in. Operators tune
 * the live values in the global JSON file (`~/.tapplack/config.json`, see
 * `tapplack config`):
 *   - identity & mission
 *   - provider catalogue (endpoint, model default, key env var)
 *   - mode, single agent, final agent, agents (arbitrary ids), workflow order
 *   - per-agent division, model routing, fallback chains, tools, budgets
 *   - runtime limits (timeouts, retries, caps)
 *
 * Environment variables remain optional overrides. Changing an agent's
 * model/provider requires NO code change elsewhere.
 */

import { env } from './env.js';
import { agentEnvPrefix, isSkillMode, loadTapplackConfig } from './tapplack.config.js';
import type { TapplackAgentSettings } from './tapplack.config.js';
import { buildSkillRegistry } from '../skills/index.js';
import type {
  AgentMode,
  CompanyConfig,
  ProviderConfig,
  ProviderId,
  RoleConfig,
  RoleId,
  RuntimeConfig,
  ToolName,
} from '../types.js';

/* -------------------------------------------------------------------------- */
/* Providers                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Premium providers first (used by CEO/CTO), free-tier OpenAI-compatible
 * gateways after (used by Engineer/QA), local Ollama last as a zero-cost net.
 */
export const PROVIDERS: readonly ProviderConfig[] = [
  {
    id: 'gemini',
    kind: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    apiKeyEnv: 'GEMINI_API_KEY',
    modelEnv: 'GEMINI_MODEL',
  },
  {
    id: 'anthropic',
    kind: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-5-5',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    modelEnv: 'ANTHROPIC_MODEL',
  },
  {
    id: 'openai',
    kind: 'openai-compatible',
    label: 'OpenAI',
    defaultModel: 'gpt-4.1-mini',
    apiKeyEnv: 'OPENAI_API_KEY',
    baseUrlEnv: 'OPENAI_BASE_URL',
    defaultBaseUrl: 'https://api.openai.com/v1',
    modelEnv: 'OPENAI_MODEL',
  },
  {
    id: 'groq',
    kind: 'openai-compatible',
    label: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    apiKeyEnv: 'GROQ_API_KEY',
    baseUrlEnv: 'GROQ_BASE_URL',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    modelEnv: 'GROQ_MODEL',
  },
  {
    id: 'openrouter',
    kind: 'openai-compatible',
    label: 'OpenRouter',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    baseUrlEnv: 'OPENROUTER_BASE_URL',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    modelEnv: 'OPENROUTER_MODEL',
  },
  {
    id: 'together',
    kind: 'openai-compatible',
    label: 'Together AI',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    apiKeyEnv: 'TOGETHER_API_KEY',
    baseUrlEnv: 'TOGETHER_BASE_URL',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    modelEnv: 'TOGETHER_MODEL',
  },
  {
    id: 'mistral',
    kind: 'openai-compatible',
    label: 'Mistral AI',
    defaultModel: 'mistral-small-latest',
    apiKeyEnv: 'MISTRAL_API_KEY',
    baseUrlEnv: 'MISTRAL_BASE_URL',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    modelEnv: 'MISTRAL_MODEL',
  },
  {
    id: 'deepseek',
    kind: 'openai-compatible',
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    baseUrlEnv: 'DEEPSEEK_BASE_URL',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    modelEnv: 'DEEPSEEK_MODEL',
  },
  {
    id: 'ollama',
    kind: 'openai-compatible',
    label: 'Ollama (local)',
    defaultModel: 'qwen2.5:7b-instruct',
    baseUrlEnv: 'OLLAMA_BASE_URL',
    defaultBaseUrl: 'http://localhost:11434/v1',
    modelEnv: 'OLLAMA_MODEL',
    keyless: true,
  },
] as const;

/* -------------------------------------------------------------------------- */
/* Roles                                                                      */
/* -------------------------------------------------------------------------- */

const WEB_TOOLS: ToolName[] = ['web_search', 'web_fetch'];
const FILE_WRITE_TOOLS: ToolName[] = ['delete_file', 'rename_file'];
const ENGINEER_TOOLS: ToolName[] = [
  'read_file',
  'write_file',
  ...FILE_WRITE_TOOLS,
  'list_dir',
  'run_command',
  ...WEB_TOOLS,
];
const READ_ONLY_TOOLS: ToolName[] = ['read_file', 'list_dir'];
const RESEARCH_TOOLS: ToolName[] = [
  'read_file',
  'write_file',
  ...FILE_WRITE_TOOLS,
  'list_dir',
  ...WEB_TOOLS,
];

/**
 * Code-level defaults for built-in agents. The global JSON config can override
 * any field or add entirely new agents; unknown ids get safe defaults (no tools
 * unless explicitly granted).
 */
export const DEFAULT_AGENTS: Readonly<Record<string, RoleConfig>> = {
  assistant: {
    id: 'assistant',
    title: 'Tapplack Assistant',
    division: 'General',
    provider: 'gemini',
    fallback: ['anthropic', 'openrouter', 'groq', 'ollama'],
    temperature: 0.2,
    maxTokens: 8192,
    tools: ENGINEER_TOOLS,
    reportsTo: null,
  },
  ceo: {
    id: 'ceo',
    title: 'Chief Executive Officer',
    division: 'Executive',
    provider: 'gemini',
    fallback: ['anthropic', 'groq', 'openrouter'],
    temperature: 0.3,
    maxTokens: 4096,
    tools: [],
    reportsTo: null,
  },
  cto: {
    id: 'cto',
    title: 'Chief Technology Officer',
    division: 'Engineering',
    provider: 'anthropic',
    fallback: ['gemini', 'openrouter', 'groq'],
    temperature: 0.2,
    maxTokens: 6144,
    tools: READ_ONLY_TOOLS,
    reportsTo: 'ceo',
  },
  senior_engineer: {
    id: 'senior_engineer',
    title: 'Senior Engineer',
    division: 'Engineering',
    provider: 'groq',
    fallback: ['openrouter', 'deepseek', 'together', 'ollama'],
    temperature: 0.15,
    maxTokens: 8192,
    tools: ENGINEER_TOOLS,
    reportsTo: 'cto',
  },
  qa_reviewer: {
    id: 'qa_reviewer',
    title: 'QA Reviewer',
    division: 'Quality',
    provider: 'openrouter',
    fallback: ['groq', 'gemini', 'mistral'],
    temperature: 0.1,
    maxTokens: 4096,
    tools: ['read_file', 'list_dir', 'run_command'],
    reportsTo: 'cto',
  },
  researcher: {
    id: 'researcher',
    title: 'Market & Tech Researcher',
    division: 'Research',
    provider: 'gemini',
    fallback: ['openrouter', 'groq', 'mistral'],
    temperature: 0.4,
    maxTokens: 4096,
    tools: RESEARCH_TOOLS,
    reportsTo: 'ceo',
  },
};

/** Backwards-compatible alias for code that still imports `ROLES`. */
export const ROLES = DEFAULT_AGENTS;

/** Default multi-agent pipeline. Single mode ignores this. */
export const WORKFLOW_ORDER: readonly RoleId[] = [
  'ceo',
  'cto',
  'senior_engineer',
  'qa_reviewer',
];

/* -------------------------------------------------------------------------- */
/* Runtime                                                                    */
/* -------------------------------------------------------------------------- */

function buildRuntime(): RuntimeConfig {
  return {
    requestTimeoutMs: env.getNumber('REQUEST_TIMEOUT_MS', 120_000),
    retryAttempts: env.getNumber('RETRY_ATTEMPTS', 2),
    retryBaseDelayMs: env.getNumber('RETRY_BASE_DELAY_MS', 1_200),
    retryMaxDelayMs: env.getNumber('RETRY_MAX_DELAY_MS', 20_000),
    maxToolRounds: env.getNumber('MAX_TOOL_ROUNDS', 8),
    maxAgentCallsPerRun: env.getNumber('MAX_AGENT_CALLS_PER_RUN', 24),
    logLevel: (env.get('LOG_LEVEL', 'info') as RuntimeConfig['logLevel']) ?? 'info',
    workspaceDir: env.getPath('DEFAULT_WORKSPACE', './workspace'),
    runsDir: env.getPath('DEFAULT_RUNS_DIR', './runs'),
    allowNetworkTools: env.getBool('ALLOW_NETWORK_TOOLS', true),
    maxTaskRetries: env.getNumber('MAX_TASK_RETRIES', 3),
    errorLogsDir: env.get('ERROR_LOGS_DIR'),
  };
}

/* -------------------------------------------------------------------------- */
/* Env overrides for role routing                                             */
/* -------------------------------------------------------------------------- */

const VALID_PROVIDER_IDS = new Set<string>(PROVIDERS.map((p) => p.id));

function isProviderId(value: string): value is ProviderId {
  return VALID_PROVIDER_IDS.has(value);
}

function applyRoleOverrides(role: RoleConfig): RoleConfig {
  const prefix = agentEnvPrefix(role.id);
  const providerOverride = env.get(`${prefix}_PROVIDER`);
  const fallbackOverride = env.getList(`${prefix}_FALLBACK`);
  const modelOverride = env.get(`${prefix}_MODEL`);

  const next: RoleConfig = { ...role };

  if (providerOverride) {
    if (isProviderId(providerOverride)) next.provider = providerOverride;
    else process.stderr.write(`warn: ${prefix}_PROVIDER="${providerOverride}" is not a known provider; ignored\n`);
  }

  if (fallbackOverride.length > 0) {
    const valid = fallbackOverride.filter(isProviderId);
    const dropped = fallbackOverride.filter((id) => !isProviderId(id));
    if (dropped.length > 0) {
      process.stderr.write(`warn: ${prefix}_FALLBACK dropped unknown ids: ${dropped.join(', ')}\n`);
    }
    next.fallback = valid;
  }

  if (modelOverride) next.model = modelOverride;

  const skillModeOverride = env.get(`${prefix}_SKILL_MODE`);
  if (isSkillMode(skillModeOverride)) next.skillMode = skillModeOverride;

  const skillsOverride = env.getList(`${prefix}_SKILLS`);
  if (skillsOverride.length > 0) next.skills = skillsOverride;

  const autoApplyOverride = env.get(`${prefix}_AUTO_APPLY`);
  if (autoApplyOverride !== undefined) {
    next.autoApply = autoApplyOverride === '1' || autoApplyOverride === 'true';
  }

  // Never fall back to ourselves; de-duplicate while preserving order.
  next.fallback = [...new Set([...next.fallback, next.provider])].filter((id) => id !== next.provider);

  return next;
}

/* -------------------------------------------------------------------------- */
/* Public loader                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Merge one config-defined agent over its built-in default.
 *
 * The global JSON file is authoritative for every field it declares; built-in
 * defaults only fill in what the operator left out. Unknown agents get safe
 * defaults (no tools) so adding an agent never silently grants file access.
 */
function toRoleConfig(id: string, settings: TapplackAgentSettings | undefined): RoleConfig {
  const builtIn = DEFAULT_AGENTS[id];

  const role: RoleConfig = {
    id,
    title: settings?.title ?? builtIn?.title ?? id,
    division: settings?.division ?? builtIn?.division ?? 'General',
    provider: settings?.provider ?? builtIn?.provider ?? 'gemini',
    fallback: settings?.fallback ?? builtIn?.fallback ?? [],
    temperature: settings?.temperature ?? builtIn?.temperature ?? 0.2,
    maxTokens: settings?.maxTokens ?? builtIn?.maxTokens ?? 4096,
    tools: settings?.tools ?? builtIn?.tools ?? [],
    reportsTo:
      settings?.reportsTo === undefined ? (builtIn?.reportsTo ?? null) : settings.reportsTo,
    skills: settings?.skills ?? builtIn?.skills ?? [],
    skillMode: settings?.skillMode ?? builtIn?.skillMode ?? 'off',
    autoApply: settings?.autoApply ?? builtIn?.autoApply ?? true,
  };

  if (settings?.model !== undefined && settings.model.length > 0) role.model = settings.model;
  if (settings?.prompt) role.prompt = settings.prompt;
  if (settings?.rules) role.rules = settings.rules;
  if (settings?.outputContract) role.outputContract = settings.outputContract;
  if (settings?.enabled !== undefined) role.enabled = settings.enabled;
  if (settings?.contextBudget !== undefined) role.contextBudget = settings.contextBudget;
  if (settings?.tokenBudget !== undefined) role.tokenBudget = settings.tokenBudget;
  if (settings?.skillBudget !== undefined) role.skillBudget = settings.skillBudget;

  return role;
}

export function loadCompanyConfig(): CompanyConfig {
  const global = loadTapplackConfig().config;

  const roles: Record<RoleId, RoleConfig> = {};
  for (const [id, settings] of Object.entries(global.agents)) {
    roles[id] = applyRoleOverrides(toRoleConfig(id, settings));
  }

  const isEnabled = (id: string): boolean =>
    Boolean(roles[id]) && roles[id]?.enabled !== false;

  const modeRaw = env.get('TAPPLACK_MODE', global.mode) ?? global.mode;
  const mode: AgentMode = modeRaw === 'multi' ? 'multi' : 'single';

  const singleRaw = env.get('TAPPLACK_SINGLE_AGENT', global.singleAgent) ?? global.singleAgent;
  const singleAgent = isEnabled(singleRaw)
    ? singleRaw
    : (Object.keys(roles).find(isEnabled) ?? 'assistant');

  const finalRaw = env.get('TAPPLACK_FINAL_AGENT') ?? global.finalAgent ?? '';
  const finalAgent = finalRaw && isEnabled(finalRaw) ? finalRaw : null;

  const orderRaw = env.get('TAPPLACK_WORKFLOW_ORDER');
  const requestedOrder = orderRaw
    ? orderRaw.split(',').map((id) => id.trim()).filter(Boolean)
    : [...global.workflowOrder];
  const workflowOrder = [...new Set(requestedOrder)].filter(isEnabled);

  const runtime = buildRuntime();
  const skills = buildSkillRegistry(global.skills, runtime.workspaceDir);

  return {
    name: env.get('COMPANY_NAME', global.company.name) as string,
    tagline: env.get('COMPANY_TAGLINE', global.company.tagline) as string,
    mission: env.get('COMPANY_MISSION', global.company.mission) as string,
    mode,
    singleAgent,
    finalAgent,
    providers: PROVIDERS.map((p) => ({
      ...p,
      model: global.providers[p.id]?.model,
    })),
    skills,
    roles,
    workflowOrder,
    features: global.features,
    runtime,
  };
}

/** Provider lookup with a hard failure for unknown ids (fail fast, loud). */
export function getProviderConfig(config: CompanyConfig, id: ProviderId): ProviderConfig {
  const found = config.providers.find((p) => p.id === id);
  if (!found) throw new Error(`Provider "${id}" is not declared in the provider catalogue`);
  return found;
}

/** Resolve the effective model for a role, honouring its optional override. */
export function resolveModel(config: CompanyConfig, role: RoleConfig): string {
  if (role.model) return role.model;
  return getProviderConfig(config, role.provider).defaultModel;
}

/** Full ordered chain (primary first) as provider ids. */
export function resolveProviderChain(role: RoleConfig): ProviderId[] {
  return [role.provider, ...role.fallback];
}
