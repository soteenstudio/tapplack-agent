---
title: Config file
description: The complete ~/.tapplack/config.json schema, defaults, and validation rules.
---

Tapplack reads one JSON file. This page is the field-by-field reference. For the practical editing
workflow, see [Configuration](/guides/configuration/).

## Location

| Platform | Path |
| --- | --- |
| Linux / macOS | `~/.tapplack/config.json` |
| Windows | `%USERPROFILE%\.tapplack\config.json` |

Override with `TAPPLACK_CONFIG`. The file is created on first use. Invalid JSON is reported, never
silently replaced.

## Top level

```json
{
  "version": 1,
  "mode": "single",
  "singleAgent": "assistant",
  "finalAgent": "ceo",
  "company": { "name": "", "tagline": "", "mission": "" },
  "defaultProvider": "gemini",
  "runtime": {},
  "providers": {},
  "agents": {},
  "skills": {},
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"],
  "features": {}
}
```

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `version` | number | `1` | Schema version. |
| `mode` | `"single"` \| `"multi"` | `"single"` | Execution mode. |
| `singleAgent` | agent id | `"assistant"` | Agent used in single mode. |
| `finalAgent` | agent id \| `null` | `"ceo"` | Optional synthesis stage in multi mode. |
| `company` | object | see below | Identity and mission. |
| `defaultProvider` | provider id | `"gemini"` | Display/session default. |
| `runtime` | object | see below | Limits, paths, policies. |
| `providers` | object | see below | Per-provider settings. |
| `agents` | object | see below | Agent definitions. |
| `skills` | object | `{}` | Declared skills. |
| `workflowOrder` | agent id[] | `["ceo","cto","senior_engineer","qa_reviewer"]` | Multi-mode order. |
| `features` | object | see below | v0.2026.2 learning, skills, delegation and intervention settings. |

## `company`

| Field | Type | Default |
| --- | --- | --- |
| `name` | string | `"Tapplack Agent"` |
| `tagline` | string | `"Autonomous software delivery, orchestrated from your terminal."` |
| `mission` | string | A built-in mission statement. |

These appear in prompts and reports.

## `runtime`

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `requestTimeoutMs` | number | `120000` | Per-request timeout. |
| `retryAttempts` | number | `2` | Retries per provider. |
| `retryBaseDelayMs` | number | `1200` | Initial backoff. |
| `retryMaxDelayMs` | number | `20000` | Backoff ceiling. |
| `maxToolRounds` | number | `8` | Tool rounds per agent call. |
| `maxAgentCallsPerRun` | number | `24` | Total calls per run. |
| `maxTaskRetries` | number | `3` | Retries per failed task/stage. |
| `errorLogsDir` | string | `""` | Error-log dir; empty means `<runsDir>/error-logs`. |
| `logLevel` | enum | `"info"` | `debug`, `info`, `warn`, `error`, `silent`. |
| `workspaceDir` | string | `"./workspace"` | The only writable root. |
| `runsDir` | string | `"./runs"` | Artifact root. |
| `allowNetworkTools` | boolean | `false` | Web tools and network package commands. |

Paths support `~` and are resolved to absolute paths. Relative paths are resolved from where the CLI
is launched.

## `features`

All fields are optional. A missing field uses the default below.

| Path | Type | Default | Meaning |
| --- | --- | --- | --- |
| `learning.enabled` | boolean | `true` | Keep time-weighted notes on this device. |
| `learning.maxEntries` | number | `40` | Maximum remembered entries. |
| `learning.maxAgeDays` | number | `30` | Drop entries older than this. |
| `learning.contextChars` | number | `2000` | Character budget injected into a run. |
| `learning.path` | string | `~/.tapplack/learning.json` | Store location. |
| `skillCreation.enabled` | boolean | `false` | Let an agent write a new skill. |
| `skillCreation.verify` | boolean | `true` | Re-read and parse a skill after writing. |
| `skillCreation.dedupe` | boolean | `true` | Refuse duplicate skill content. |
| `delegation.enabled` | boolean | `false` | Let a manager call subagents. |
| `delegation.maxDepth` | number | `1` | Child depth; `1` forbids grandchildren. |
| `delegation.maxCalls` | number | `4` | Subagent calls per run. |
| `delegation.skipSimple` | boolean | `true` | Skip delegation for chat, meta, question and vague input. |
| `intervention.enabled` | boolean | `true` | Allow a bounded question during a run. |
| `intervention.maxQuestions` | number | `2` | Questions per run. |
| `intervention.maxOptions` | number | `4` | Options shown per question (max 6). |
| `intervention.timeoutMs` | number | `7000` | Deadline before the default answer is used. |
| `intervention.defaultAnswer` | string | `"Continue with the safest default."` | Answer on timeout or blank input. |
| `independentVerification` | boolean | `true` | Prefer review by a different role than the producer. |

Set any field with a dotted key, for example:

```bash
tapplack config set features.delegation.enabled true
tapplack config set features.learning.maxAgeDays 14
```

## `providers`

A map keyed by provider id. Each entry:

| Field | Type | Meaning |
| --- | --- | --- |
| `apiKey` | string | Credential (omit for Ollama). Empty means “use the env var”. |
| `model` | string | Model override. |
| `baseUrl` | string | Endpoint override (OpenAI-compatible providers). |

Supported ids and defaults:

| Id | Default model | Default base URL |
| --- | --- | --- |
| `gemini` | `gemini-2.5-flash` | Google endpoint |
| `anthropic` | `claude-sonnet-5-5` | Anthropic endpoint |
| `openai` | `gpt-4.1-mini` | `https://api.openai.com/v1` |
| `groq` | `llama-3.3-70b-versatile` | `https://api.groq.com/openai/v1` |
| `openrouter` | `meta-llama/llama-3.3-70b-instruct:free` | `https://openrouter.ai/api/v1` |
| `together` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` | `https://api.together.xyz/v1` |
| `mistral` | `mistral-small-latest` | `https://api.mistral.ai/v1` |
| `deepseek` | `deepseek-chat` | `https://api.deepseek.com/v1` |
| `ollama` | `qwen2.5:7b-instruct` | `http://localhost:11434/v1` |

Unknown provider ids are rejected at load time.

## `agents`

A map of agent id to settings. Ids must match `^[a-z][a-z0-9_-]*$`. Built-in ids are `assistant`,
`ceo`, `researcher`, `cto`, `senior_engineer`, `qa_reviewer`; any other id is allowed and gets safe
defaults (no tools).

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `title` | string | built-in title or id | Display name. |
| `division` | string | `"General"` | Organizational label. |
| `provider` | provider id | built-in or `defaultProvider` | Primary provider. |
| `fallback` | provider id[] | built-in or `[]` | Fallback order. |
| `model` | string | unset | Overrides the provider model. |
| `temperature` | number | built-in (0.1–0.4) | Sampling temperature. |
| `maxTokens` | number | built-in (4096–8192) | Output budget per call. |
| `tools` | tool name[] | built-in or `[]` | Allowed tools. |
| `reportsTo` | agent id \| `null` | built-in | Prompt org chart. |
| `prompt` | string | built-in prompt | Custom system prompt. |
| `rules` | string | unset | Extra rules appended. |
| `outputContract` | string | unset | Output format appended. |
| `enabled` | boolean | `true` | Set `false` to skip in the pipeline. |
| `contextBudget` | number | built-in | Character budget for multi-mode context. |
| `tokenBudget` | number | built-in | Hard token ceiling per invocation. |
| `skills` | string[] | `[]` | Pinned skill ids. |
| `skillMode` | enum | `"off"` | `off`, `manual`, `auto`. |
| `skillBudget` | number | built-in | Character budget for skill instructions. |
| `autoApply` | boolean | `true` | Run side effects without approval. |

### Built-in agent defaults

| Id | Provider | Fallback | Temperature | Max tokens | Tools |
| --- | --- | --- | --- | --- | --- |
| `assistant` | `gemini` | anthropic, openrouter, groq, ollama | 0.2 | 8192 | All eight. |
| `ceo` | `gemini` | anthropic, groq, openrouter | 0.3 | 4096 | None. |
| `researcher` | `gemini` | openrouter, groq, mistral | 0.4 | 4096 | Files + web. |
| `cto` | `anthropic` | gemini, openrouter, groq | 0.2 | 6144 | `read_file`, `list_dir`. |
| `senior_engineer` | `groq` | openrouter, deepseek, together, ollama | 0.15 | 8192 | All eight. |
| `qa_reviewer` | `openrouter` | groq, gemini, mistral | 0.1 | 4096 | `read_file`, `list_dir`, `run_command`. |

### Tool names

`read_file`, `write_file`, `delete_file`, `rename_file`, `list_dir`, `run_command`, `web_search`,
`web_fetch`.

### Skill modes

| Value | Effect on loading | Effect on `autoApply` |
| --- | --- | --- |
| `off` | No skills. | Unchanged. |
| `manual` | Pinned skills preloaded. | Sets `false`. |
| `auto` | Catalogue + `use_skill` tool. | Sets `true`. |

## `skills`

A map of skill id to settings.

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | string | Display name. |
| `description` | string | Shown in catalogues. |
| `instructions` | string | Inline Markdown. |
| `path` | string | File or directory containing `SKILL.md`. |
| `enabled` | boolean | Set `false` to ignore. |

Instructions are capped at 40,000 characters. Discovered skills under `.tapplack/skills/` merge
with declared ones; declared entries win.

## Validation

| Rule | Behavior |
| --- | --- |
| Provider ids | Must be one of the nine. |
| Agent ids | `^[a-z][a-z0-9_-]*$`. |
| Tool names | Must be one of the eight. |
| `mode` | `single` or `multi`. |
| `skillMode` | `off`, `manual`, `auto`. |
| `logLevel` | A supported level. |
| Numbers | Must be finite and positive where applicable. |

Unknown fields are tolerated so a newer config can be read by an older build; invalid values for
known fields are rejected with the offending key named.

## Related

- [Environment variables](/reference/environment/) — take precedence over this file.
- [Configuration](/guides/configuration/) — the editing workflow.
- [Agents](/guides/agents/), [Providers](/guides/providers/), [Skills](/guides/skills/).
