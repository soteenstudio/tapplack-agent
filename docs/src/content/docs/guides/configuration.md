---
title: Configuration
description: The config file, precedence, editing workflows, dotted keys, and safe changes.
---

All durable settings live in one JSON file. There is no project-local config and no `.env` loading;
environment variables are optional overrides.

## The config file

| Platform | Default path |
| --- | --- |
| Linux / macOS | `~/.tapplack/config.json` |
| Windows | `%USERPROFILE%\.tapplack\config.json` |

Point elsewhere with `TAPPLACK_CONFIG`:

```bash
TAPPLACK_CONFIG=/path/to/config.json tapplack status
```

The file is created on first use with a complete, valid template and no secrets. If it contains
invalid JSON, Tapplack reports the error and refuses to proceed rather than silently rewriting your
settings.

## Precedence

For every setting:

1. **Environment variable**, when explicitly set.
2. **Config file** value.
3. **Built-in default.**

Environment wins. This lets CI or a one-off shell override a value without touching the file.

## Four ways to edit

### 1. Interactive editor

```bash
tapplack config
```

Outside the full-screen TUI, on a TTY, this opens an interactive menu for providers, agents, and
runtime. Otherwise it prints a masked summary. Inside a session you can also use `/config` or the
CONFIG tab.

### 2. Dotted-key commands

```bash
tapplack config set mode multi
tapplack config set singleAgent assistant
tapplack config set workflowOrder ceo,cto,senior_engineer,qa_reviewer
tapplack config set runtime.workspaceDir ./work
tapplack config set agents.assistant.skillMode manual
tapplack config set agents.assistant.skills pdf,commit
```

`set` validates types and rejects unknown providers, tools, modes, and log levels. Comma-separated
strings are split into arrays where the schema expects one.

Read a value (masked for secrets):

```bash
tapplack config get agents.assistant
tapplack config get providers.gemini.model
```

### 3. Friendly shortcuts

```bash
tapplack config key gemini                 # masked key input
tapplack config model gemini gemini-2.5-pro
tapplack config model assistant gpt-4.1-mini
tapplack config provider cto anthropic
tapplack config workspace ./work
```

### 4. Direct edit

```bash
tapplack config edit
```

This opens the file in `$EDITOR`, or Notepad on Windows. After editing, run `tapplack status` to
confirm it still parses. The file is validated on load.

## Inspecting the config

```bash
tapplack config path     # the active file path
tapplack config show     # masked summary of the whole config
tapplack config init     # create if missing
tapplack config init --force   # reset to the template (destroys settings)
```

Secrets are masked on every read path, so `show` and `get` never print a full key.

## Applying changes

- **CLI commands** take effect on the next `tapplack` invocation.
- **Inside a session**, mutating `/config` or `/skills` commands reload the in-memory config before
  the next task. The CONFIG tab only writes on `s`.
- **Direct file edits** while a session is running are not picked up until the session reloads
  config or you restart it. Restart to be sure.

## A complete example

```json
{
  "version": 1,
  "mode": "single",
  "singleAgent": "assistant",
  "finalAgent": "ceo",
  "company": {
    "name": "Tapplack Agent",
    "tagline": "Autonomous software delivery, orchestrated from your terminal.",
    "mission": "Turn a product vision into a reviewed, runnable artifact."
  },
  "defaultProvider": "gemini",
  "runtime": {
    "requestTimeoutMs": 120000,
    "retryAttempts": 2,
    "retryBaseDelayMs": 1200,
    "retryMaxDelayMs": 20000,
    "maxToolRounds": 8,
    "maxAgentCallsPerRun": 24,
    "logLevel": "info",
    "workspaceDir": "./workspace",
    "runsDir": "./runs",
    "allowNetworkTools": false,
    "maxTaskRetries": 3,
    "errorLogsDir": ""
  },
  "providers": {
    "gemini": { "apiKey": "", "model": "gemini-2.5-flash" },
    "anthropic": { "apiKey": "", "model": "claude-sonnet-5-5" },
    "ollama": { "model": "qwen2.5:7b-instruct", "baseUrl": "http://localhost:11434/v1" }
  },
  "agents": {
    "assistant": {
      "title": "Tapplack Assistant",
      "division": "General",
      "provider": "gemini",
      "fallback": ["anthropic", "ollama"],
      "temperature": 0.2,
      "maxTokens": 8192,
      "tools": ["read_file", "write_file", "list_dir", "run_command"],
      "reportsTo": null,
      "skills": [],
      "skillMode": "off",
      "autoApply": true
    }
  },
  "skills": {},
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"]
}
```

The full schema is in [Config file](/reference/config/).

## Validation rules

| Field | Rule |
| --- | --- |
| Provider ids | One of the nine supported ids. |
| Agent ids | `^[a-z][a-z0-9_-]*$`. |
| Tool names | One of the eight supported tools. |
| `mode` | `single` or `multi`. |
| `skillMode` | `off`, `manual`, or `auto`. |
| `logLevel` | A supported level. |
| `maxTokens`, limits | Positive numbers. |

Invalid values are rejected with a message naming the offending key. This is why the dotted-key
commands are safer than hand-editing.

## Backups and versioning

The config is a plain file. Copy it before large changes:

```bash
cp ~/.tapplack/config.json ~/.tapplack/config.backup.json
```

Do not commit a config that contains API keys. If you want to share a setup, share a template with
empty `apiKey` fields and use environment variables for secrets.

## Next

- [Config file reference](/reference/config/) — every field and default.
- [Environment variables](/reference/environment/) — override without editing.
- [Troubleshooting](/guides/troubleshooting/) — when a config change breaks a run.
