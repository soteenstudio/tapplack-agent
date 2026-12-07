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
 * Shared type surface for the whole runtime.
 * Every module depends on this file only — no cycles, no framework types.
 */

/* -------------------------------------------------------------------------- */
/* Providers & models                                                         */
/* -------------------------------------------------------------------------- */

export type ProviderId =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'groq'
  | 'openrouter'
  | 'together'
  | 'mistral'
  | 'deepseek'
  | 'ollama';

export type ProviderKind = 'gemini' | 'anthropic' | 'openai-compatible';

/**
 * Agent ids are intentionally open-ended: the org chart is defined by the
 * global JSON config, not by a hardcoded union. Built-in ids still get their
 * rich default prompts, but users can add, remove, or rename agents freely.
 */
export type RoleId = string;

export type AgentMode = 'single' | 'multi';

export type ToolName =
  | 'read_file'
  | 'write_file'
  | 'delete_file'
  | 'rename_file'
  | 'list_dir'
  | 'run_command'
  | 'web_search'
  | 'web_fetch'
  | 'create_skill'
  | 'delegate'
  | 'ask_user';

/**
 * How an agent receives skills.
 *  - `off`    : no skills at all.
 *  - `manual` : only the skills explicitly listed on the agent are preloaded.
 *  - `auto`   : a compact catalogue is injected and the model decides which to
 *               load through the `use_skill` tool. Convenient, but each load is
 *               an extra tool round, so it can spend more tokens than manual.
 */
export type SkillMode = 'off' | 'manual' | 'auto';

export interface SkillDefinition {
  /** Stable id used in config and by the `use_skill` tool. */
  id: string;
  name: string;
  description: string;
  /** Full Markdown instructions. */
  instructions: string;
  source: 'config' | 'file' | 'builtin';
  /** Directory the skill was loaded from, when it came from disk. */
  dir?: string;
}

/* -------------------------------------------------------------------------- */
/* v0.2026.2 feature settings                                                  */
/* -------------------------------------------------------------------------- */

export interface LearningSettings {
  /** Keep local learning on the user's device. */
  enabled: boolean;
  /** Max remembered entries before the oldest/weakest are dropped. */
  maxEntries: number;
  /** Drop entries older than this many days. */
  maxAgeDays: number;
  /** Character budget for the context injected into a run. */
  contextChars: number;
  /** Optional override for the learning store path. */
  path?: string;
}

export interface SkillCreationSettings {
  /** Allow an agent to write a new skill on the user's device. */
  enabled: boolean;
  /** Re-read and parse the written file before accepting it. */
  verify: boolean;
  /** Refuse a skill whose normalized content matches an existing one. */
  dedupe: boolean;
}

export interface DelegationSettings {
  /** Allow a manager agent to call subagents. Opt-in, like multi mode. */
  enabled: boolean;
  /** Maximum child depth. 1 means managers may call workers, no grandchildren. */
  maxDepth: number;
  /** Maximum subagent calls across one orchestration. */
  maxCalls: number;
  /** Skip delegation for chat, meta, question and vague intents. */
  skipSimple: boolean;
}

export interface InterventionSettings {
  /** Allow an agent to ask a bounded question during a run. */
  enabled: boolean;
  /** Max questions per orchestration. */
  maxQuestions: number;
  /** Max answer options shown for one question. */
  maxOptions: number;
  /** If no answer arrives in time, use this instead of blocking. */
  timeoutMs: number;
  /** Answer used on timeout or blank input. */
  defaultAnswer: string;
}

export interface FeatureSettings {
  learning: LearningSettings;
  skillCreation: SkillCreationSettings;
  delegation: DelegationSettings;
  intervention: InterventionSettings;
  /** Prefer verification by a different role/provider than the producer. */
  independentVerification: boolean;
}

/* -------------------------------------------------------------------------- */
/* Normalized conversation (provider-agnostic)                                */
/* -------------------------------------------------------------------------- */

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; toolUseId: string; name: string; content: string; isError?: boolean };

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: ContentBlock[];
  /**
   * Provider-native payload for this turn, replayed verbatim by the provider
   * that produced it. Gemini uses this to keep `thoughtSignature` on
   * function-call parts; other providers ignore it.
   */
  providerRaw?: unknown;
}

/** Convenience constructor for a plain user turn. */
export function userText(text: string): ConversationMessage {
  return { role: 'user', content: [{ type: 'text', text }] };
}

/** An action the agent wants to take that needs a human decision first. */
export interface PendingApproval {
  agentId: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
}

/** Flatten message content to plain text (used for transcripts & logging). */
export function messageToText(msg: ConversationMessage): string {
  return msg.content
    .map((b) => {
      if (b.type === 'text') return b.text;
      if (b.type === 'tool_use') return `[tool_use ${b.name}] ${JSON.stringify(b.input)}`;
      return `[tool_result ${b.toolUseId}] ${b.content}`;
    })
    .join('\n');
}

/* -------------------------------------------------------------------------- */
/* Tools                                                                      */
/* -------------------------------------------------------------------------- */

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolDefinition {
  name: ToolName | string;
  description: string;
  parameters: JsonSchemaObject;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  name: string;
  ok: boolean;
  content: string;
}

/** A file mutation captured from a side-effecting tool, used for diff display. */
export interface FileChange {
  /** Workspace-relative path. */
  path: string;
  /** Previous content, or null when the file did not exist. */
  before: string | null;
  /** New content after the write. */
  after: string;
}

export interface FileChangeEvent {
  role: RoleId;
  change: FileChange;
}

export interface ToolContext {
  /** Absolute path that all file tools are confined to. */
  workspaceDir: string;
  /** Abort signal propagated from the agent run. */
  signal: AbortSignal;
  /** Emits a human-readable line to the run log. */
  log: (message: string) => void;
  /** Optional hook fired as a command streams stdout/stderr chunks. */
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  /** Optional hook fired after a tool changes a file, before the result is returned. */
  onFileChange?: (change: FileChange) => void;
  /** Subagent depth. 0 is the top-level agent. */
  depth?: number;
  /** Remaining subagent calls for this orchestration. */
  callBudget?: number;
  /** Serializes writes shared by agents and human apply. */
  writeMutex?: {
    run<T>(fn: () => Promise<T>): Promise<T>;
  };
  /** Bounded question hook supplied by the CLI/TUI. */
  askUser?: (question: string, options: string[]) => Promise<string>;
}

export interface Tool {
  definition: ToolDefinition;
  /** Execute and always return a string payload for the model. */
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/* -------------------------------------------------------------------------- */
/* LLM adapter contract                                                       */
/* -------------------------------------------------------------------------- */

export interface LLMRequest {
  system: string;
  messages: ConversationMessage[];
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LLMUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'error';

export interface LLMResponse {
  text: string;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage: LLMUsage;
  model: string;
  provider: ProviderId;
  latencyMs: number;
  /**
   * Provider-native content for this response, so the next request can replay
   * it unchanged. Gemini returns `candidates[0].content.parts` here to preserve
   * per-part metadata such as `thoughtSignature`.
   */
  providerRaw?: unknown;
}

export interface LLMProvider {
  readonly id: ProviderId;
  readonly label: string;
  /** Model this adapter instance is bound to. */
  readonly model: string;
  /** False when required env vars (api key / base url) are missing. */
  isConfigured(): boolean;
  complete(request: LLMRequest): Promise<LLMResponse>;
}

/* -------------------------------------------------------------------------- */
/* Company configuration                                                      */
/* -------------------------------------------------------------------------- */

export interface ProviderConfig {
  id: ProviderId;
  kind: ProviderKind;
  label: string;
  /** Model used when a role does not override it. */
  defaultModel: string;
  /** Optional model override from the global JSON config. */
  model?: string;
  /** Env var holding the credential. Omit for keyless local providers. */
  apiKeyEnv?: string;
  /** Env var holding a base URL override (OpenAI-compatible providers). */
  baseUrlEnv?: string;
  /** Default base URL when {@link baseUrlEnv} is unset. */
  defaultBaseUrl?: string;
  /** Env var holding a model override. */
  modelEnv?: string;
  /** True for endpoints that need no credential (Ollama). */
  keyless?: boolean;
}

export interface RoleConfig {
  id: RoleId;
  title: string;
  division: string;
  /** Primary provider id. */
  provider: ProviderId;
  /** Ordered fallback provider ids, tried left to right. */
  fallback: ProviderId[];
  /** Optional model override; otherwise provider default applies. */
  model?: string;
  temperature: number;
  maxTokens: number;
  /** Tool names this role may call. Empty array = no tools. */
  tools: ToolName[];
  /** Role this one reports to; null for the top of the tree. */
  reportsTo: RoleId | null;
  /**
   * Custom system prompt. When omitted, the built-in prompt for this id is
   * used; unknown ids get a generic agent prompt.
   */
  prompt?: string;
  /** Optional extra rules appended to a custom prompt. */
  rules?: string;
  /** Optional output contract appended to a custom prompt. */
  outputContract?: string;
  /** Set false to keep an agent defined but out of the workflow. */
  enabled?: boolean;
  /** Character budget for context handed to this agent in multi-agent mode. */
  contextBudget?: number;
  /** Hard token ceiling for one invocation of this agent. */
  tokenBudget?: number;
  /** Skill ids preloaded for this agent (manual) or pinned (auto). */
  skills?: string[];
  /** How skills are applied. Defaults to `off`. */
  skillMode?: SkillMode;
  /** Character budget for preloaded skill instructions. */
  skillBudget?: number;
  /**
   * Whether this agent may auto-apply its own actions (tool side effects such
   * as `write_file` / `run_command`) autonomously. `false` means every action
   * must be applied by a human first (operator/dev approval layer).
   */
  autoApply?: boolean;
}

export interface CompanyConfig {
  name: string;
  tagline: string;
  mission: string;
  /** `single` runs one agent; `multi` runs the configured workflow. */
  mode: AgentMode;
  /** Agent used when mode is `single`. */
  singleAgent: RoleId;
  /** Optional agent that writes the final synthesis in multi mode. */
  finalAgent: RoleId | null;
  providers: ProviderConfig[];
  /** Named skill registry loaded from config and skill directories. */
  skills: Record<string, SkillDefinition>;
  roles: Record<RoleId, RoleConfig>;
  /** Order in which the orchestrator walks the workflow. */
  workflowOrder: RoleId[];
  /** v0.2026.2 opt-in/autonomous capabilities. */
  features: FeatureSettings;
  runtime: RuntimeConfig;
}

export interface RuntimeConfig {
  requestTimeoutMs: number;
  retryAttempts: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  /** Max tool-call round trips per agent invocation. */
  maxToolRounds: number;
  /** Hard cap on agent invocations per orchestration to avoid runaway spend. */
  maxAgentCallsPerRun: number;
  /** Max retries for a failed task before giving up. */
  maxTaskRetries: number;
  /** Directory where error log files are written. */
  errorLogsDir?: string;
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  workspaceDir: string;
  runsDir: string;
  allowNetworkTools: boolean;
}
