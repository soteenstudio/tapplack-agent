# Tapplack Agent

Tapplack Agent is a terminal command center for software tasks. By default it runs a
single configurable agent with real tools inside `workspace/`, and leaves
Markdown/JSON artifacts in `runs/`.

Multi-agent mode is opt-in: define your own agents in the global JSON config and
set `"mode": "multi"` to run them as a sequential pipeline. The built-in
CEO → CTO → Engineer → QA workflow is still available, but it is now just one
possible configuration rather than the default.

```text
 █████╗ ████████╗███╗   ███╗ █████╗
██╔══██╗╚══██╔══╝████╗ ████║██╔══██╗
███████║   ██║   ██╔████╔██║███████║
██╔══██║   ██║   ██║╚██╔╝██║██╔══██║
██║  ██║   ██║   ██║ ╚═╝ ██║██║  ██║
╚═╝  ╚═╝   ╚═╝   ╚═╝     ╚═╝╚═╝  ╚═╝
          A G E N T
```

## Install and link

```bash
pnpm install
pnpm run setup      # build + pnpm link --global
```

`pnpm run setup` links the `tapplack` command globally. After that:

```bash
tapplack
tapplack start "ship a small CLI that validates JSON files"
tapplack config
```

`pnpm build` type-checks with `tsc --noEmit`, then bundles everything under `src/` with
[tsdown](https://tsdown.dev) (Rolldown) into a single `dist/index.js` — no source maps,
no extra chunks. Use `pnpm build:fast` to skip the type-check.

For day-to-day development, `pnpm start` and `pnpm run tapplack` run the TypeScript
entrypoint directly. `node bin/tapplack.mjs ...` also works from the checkout.

## Commands

| Command | Purpose |
| --- | --- |
| `tapplack` | Open the interactive session. |
| `tapplack start` | Open the interactive session. |
| `tapplack start "task"` | Run one task through the configured mode (single by default). |
| `tapplack start --force "task"` | Bypass the intent gate and run the configured workflow anyway. |
| `tapplack start --status` | Show provider routing and readiness. |
| `tapplack config` | Manage the global JSON config (menu on a TTY). |
| `tapplack config show` | Print a masked summary of the config. |
| `tapplack config key gemini` | Prompt for an API key without echoing it. |
| `tapplack config model gemini gemini-2.5-pro` | Set a provider model. |
| `tapplack config provider cto anthropic` | Set an agent's primary provider. |
| `tapplack config set mode multi` | Enable the multi-agent pipeline. |
| `tapplack config edit` | Open the JSON file in `$EDITOR` / Notepad. |
| `tapplack config skill ...` | Alias for the skill commands below. |
| `tapplack skills` | List registered skills and agent bindings. |
| `tapplack skills attach assistant pdf_report` | Pin a skill to an agent. |
| `tapplack skills mode assistant manual` | Set `off`, `manual`, or `auto` skill mode. |
| `tapplack status` | Provider readiness table. |
| `tapplack doctor` | Runtime and safety diagnostics. |

Inside the interactive session, use `/status`, `/config`, `/skills`, `/help`, and
`/exit`. **Tab completes slash commands and subcommands** (for example `/sk` →
`/skills`, `/skills att` → `/skills attach`). A misspelled command gets a
did-you-mean hint instead of being sent to the model. Prefix a task with
`/force ` to skip the intent gate for that one request.

## Intent gate

Not every line typed into a terminal is a task. Before any provider call, Tapplack
classifies the input locally:

| Intent | Example | Behaviour |
| --- | --- | --- |
| `chat` | `hao`, `hi`, `thanks` | short local reply; no files, no quota |
| `meta` | `what can you do?` | local capability/command summary |
| `vague` | `fix it` | asks for the missing detail |
| `question` | `what is a closure?` | one provider call, no tools |
| `task` | `build a todo page in workspace` | run the configured mode (single agent by default) |

The gate is a cheap heuristic, not a second LLM. If it misclassifies a real
task, `--force` (or `/force <task>` in the REPL) skips it. The full task text is
always shown in a `TASK RECEIPT` box; long prompts are wrapped, never truncated.

In multi-agent mode the first stage can also make a second-layer
`ACTION: build|answer|clarify` decision, so a task that reaches the pipeline can
stop after planning instead of building something nobody asked for.

## Single vs multi agent

| Mode | Default? | Behaviour |
| --- | --- | --- |
| `single` | yes | One agent (`singleAgent`, default `assistant`) owns the task end to end. Fast, one call, full tools. |
| `multi` | no | Runs `workflowOrder` sequentially, then `finalAgent` if configured. Every agent, prompt, provider, tool, and budget is config-driven. |

To enable multi-agent mode, edit `~/.tapplack/config.json` and set:

```json
{
  "mode": "multi",
  "finalAgent": "ceo",
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"]
}
```

Built-in agents (`assistant`, `ceo`, `researcher`, `cto`, `senior_engineer`,
`qa_reviewer`) keep their rich default prompts. Any other id is a custom agent:
it gets a generic prompt and **no tools unless you grant them explicitly**.

## Global JSON configuration

Tapplack no longer depends on a project-local `.env`. Settings live in one global
file:

- Linux / macOS: `~/.tapplack/config.json`
- Windows: `%USERPROFILE%\.tapplack\config.json`
- Override the location with `TAPPLACK_CONFIG=/path/to/config.json`

The first `tapplack` command that needs configuration creates a template
automatically. Secrets are stored in this file; on POSIX it is written with
`0600` permissions.

```jsonc
{
  "version": 1,
  "mode": "single",
  "singleAgent": "assistant",
  "finalAgent": "ceo",
  "workflowOrder": ["ceo", "cto", "senior_engineer", "qa_reviewer"],
  "company": {
    "name": "Tapplack Agent",
    "tagline": "Autonomous software delivery, orchestrated from your terminal.",
    "mission": "..."
  },
  "defaultProvider": "gemini",
  "runtime": {
    "workspaceDir": "./workspace",
    "runsDir": "./runs",
    "logLevel": "info",
    "maxToolRounds": 8,
    "maxAgentCallsPerRun": 24,
    "allowNetworkTools": false
  },
  "providers": {
    "gemini": { "apiKey": "…", "model": "gemini-2.5-flash" },
    "openai": { "apiKey": "", "model": "gpt-4.1-mini", "baseUrl": "https://api.openai.com/v1" }
  },
  "agents": {
    "assistant": {
      "title": "Tapplack Assistant",
      "provider": "gemini",
      "fallback": ["anthropic", "openrouter", "groq", "ollama"],
      "tools": ["read_file", "write_file", "list_dir", "run_command"],
      "skills": ["pdf_report"],
      "skillMode": "manual",
      "autoApply": false
    },
    "ceo": { "provider": "gemini", "fallback": ["anthropic", "groq", "openrouter"] }
  },
  "skills": {
    "pdf_report": { "path": "~/.tapplack/skills/pdf_report" }
  }
}
```

`tapplack config` masks every secret when displaying it. `tapplack config get` masks
secret keys too; `tapplack config set` accepts dotted paths such as
`runtime.workspaceDir`, `providers.groq.model`, `agents.qa_reviewer.fallback`,
`agents.assistant.skills`, `agents.assistant.skillMode`, `skills.<id>.path`,
`mode`, `singleAgent`, `finalAgent`, and `workflowOrder`.

### Custom agents

Agents are ordinary entries under `agents`. Ids are arbitrary (lowercase
letters/numbers/`_`/`-`). Every field is optional; omitted fields fall back to
safe defaults.

```jsonc
{
  "mode": "multi",
  "workflowOrder": ["planner", "builder", "reviewer"],
  "finalAgent": "planner",
  "agents": {
    "planner": {
      "title": "Planner",
      "provider": "gemini",
      "prompt": "Break the task into small, verifiable steps. Output a numbered plan.",
      "rules": "Do not write code. Do not run commands.",
      "tools": []
    },
    "builder": {
      "title": "Builder",
      "provider": "groq",
      "fallback": ["openrouter", "ollama"],
      "prompt": "Implement the plan using the workspace tools.",
      "tools": ["read_file", "write_file", "list_dir", "run_command"],
      "contextBudget": 24000,
      "tokenBudget": 100000
    },
    "reviewer": {
      "title": "Reviewer",
      "provider": "openrouter",
      "prompt": "Read the delivered files and report what is correct and what is missing.",
      "tools": ["read_file", "list_dir", "run_command"]
    }
  }
}
```

Custom agents can also set `model`, `temperature`, `maxTokens`, `reportsTo`,
`division`, `outputContract`, `enabled`, `contextBudget` / `tokenBudget`, plus
`skills`, `skillMode`, `skillBudget`, and `autoApply`.

### Skills

Agents can be given third-party skills. A skill is a Markdown instruction pack,
usually a directory with a `SKILL.md`:

```text
~/.tapplack/skills/<id>/SKILL.md            # global
<project>/.tapplack/skills/<id>/SKILL.md   # project
<workspace>/.tapplack/skills/<id>/SKILL.md # per-workspace
```

`SKILL.md` uses optional `---` frontmatter (`name`, `description`) followed by
the instruction Markdown body:

```markdown
---
name: PDF Report
description: Build a polished PDF report from notes.
---

# PDF Report

Always start with a summary table before the details.
```

The skill id is the directory name (`pdf_report`); frontmatter overrides the
display name and description, and the heading becomes the default name.

Config-defined skills can also be added inline (`instructions`), pointed at a file
or directory (`path`), override metadata, or be disabled with `enabled: false`.

#### Manual vs auto apply

Each agent picks how skills are applied via `agents.<id>.skillMode` and pins its
own instruction list via `agents.<id>.skills` (list of skill ids):

| Mode | Behaviour | Cost |
| --- | --- | --- |
| `off` | no skills for the agent | — |
| `manual` | only pinned skills are preloaded into the system prompt | predictable, cheapest; extra tokens only for skills actually used |
| `auto` | a compact catalogue of all registered skills is injected, and the model loads a skill on demand via the synthetic `use_skill` tool | convenient, but each load is an extra tool round and can be more wasteful |

The developer chooses per agent: `/skills mode <agent> manual` (or `auto`) and
`/skills attach <agent> <skill>`.

```bash
tapplack skills
tapplack skills attach assistant pdf_report
tapplack skills mode assistant manual
tapplack skills mode assistant auto
tapplack skills show pdf_report
tapplack config set agents.assistant.skills pdf_report
tapplack config set agents.assistant.skillMode auto
tapplack config set agents.assistant.autoApply false
tapplack config skill add pdf_report --path ~/.tapplack/skills/pdf_report
```

#### Auto-apply actions (human gate)

Every agent action that has side effects — file writes (`write_file`) and shell
commands (`run_command`) — goes through the agent's `autoApply` flag:

- `autoApply: false` — the agent does **not** apply such actions itself. The
  tool call is blocked and the run reports the action as pending human application.
- `autoApply: true` — the agent applies the action itself (default).

The flag stays in sync with the skill mode: `manual` ⇒ `autoApply: false`
(human-curated application), `auto` ⇒ `autoApply: true` (agent-driven). It can
also be set directly via the JSON config, `/config` menu (agent editor, field
`9`), or environment:

```bash
tapplack config set agents.assistant.autoApply false
ROLE_ASSISTANT_AUTO_APPLY=false tapplack start "..."
```

Blocked actions surface as tool errors, e.g.
`Action "write_file" was blocked: this agent has autoApply disabled. Re-enable it
with agents.<id>.autoApply (or /skills mode <agent> auto) to let the agent apply
this action itself.`

Instead of failing silently, the agent now **stops and surfaces the pending
action** (`ACTION NEEDS APPROVAL`) with the tool name and args. The REPL asks:

```text
ACTION NEEDS APPROVAL
  agent      senior_engineer
  action     write_file src/app.ts
  ...

  a  apply this exact action now
  m  keep it pending for later
```

Answering `a` applies the exact reviewed tool action; it does not rerun the agent
or regenerate the action. Answering anything else (or `m`) keeps it pending in
the current REPL session so `/apply` can execute it later. Pending approvals are
in-memory only, so resolve or cancel one before exiting. The decision is recorded
in the run report (`pendingApproval`) and in `runs/<run-id>/FINAL.md`.

Every applied write is shown in the terminal as a unified diff (new files are
shown as full `+` additions), so you can review the exact lines the agent
changed before they disappear into the artifacts directory:

```text
[ASSISTANT] update src/app.ts +2 -1
  @@ -1,3 +1,4 @@
     1    1   const root = document.querySelector('#app');
     2      - const items = [];
          2 + const title = 'Tasks';
          3 + const items = load();
     3    4   render(items);
```

You can also apply a pending action yourself at any time with the `/apply` slash
command (manual apply):

```text
you › /apply
+- APPLYING ACTION --------------------------------------------------------+
| agent      senior_engineer                                            |
| action     write_file src/app.ts  (42 lines · 1180 bytes)              |
+------------------------------------------------------------------------+
```

`/apply` executes the exact pending action (file write / shell command) through
the same safety-gated tool layer, prints a fresh preview and resulting diff, then
clears the pending state on success. It never reruns the agent. A failed action
stays pending for a retry. Use `/apply status` to inspect the action and preview
it again, or `/apply cancel` to discard it. Starting another task is blocked
while an approval is pending so it cannot be silently replaced.

### Session context

Each interactive REPL launch creates an isolated chat session under
`runs/sessions/<session-id>.md`. User tasks and Tapplack's final reports are appended
to that session transcript and the accumulated context is handed to later tasks
as `PRIOR CONTEXT FROM EARLIER IN THIS SESSION`. A new REPL launch starts a fresh
session and does not mix its memory with earlier sessions.

When a manual-approval action is applied, Tapplack resumes the original task in a
new agent invocation. The agent is instructed to inspect the current workspace,
avoid repeating completed work, perform any remaining actions, and verify the
result. If another action needs approval, the approval/resume cycle repeats until
the agent finishes or the operator leaves an action pending.

### Environment overrides

Explicit environment variables still win over the JSON file:

```bash
GEMINI_API_KEY=... tapplack start "..."       # temporary override
ROLE_CTO_PROVIDER=groq tapplack start "..."   # temporary routing override
TAPPLACK_MODE=multi tapplack start "..."          # temporary mode override
ROLE_ASSISTANT_SKILLS=pdf_report tapplack start "..."   # temporary skill pin
ROLE_ASSISTANT_SKILL_MODE=auto tapplack start "..."     # temporary skill mode
ROLE_ASSISTANT_AUTO_APPLY=false tapplack start "..."    # temporary human-gate switch
```

`.env` files are not loaded automatically.

## Terminal output

- Each agent has its own badge/colour. Built-ins: `[ASSISTANT]`, `[CEO]`,
  `[RESEARCHER]`, `[CTO]`, `[SENIOR_ENGINEER]`, `[QA_REVIEWER]`; custom ids get
  an uppercase badge automatically.
- Log levels use `INF`, `WRN`, `ERR`, and `OK` badges.
- The session header shows the active mode, primary agent chain, and routing.
- Run summaries use boxes for `WHAT SHIPPED`, `EVIDENCE`, `COST`, `OPEN ISSUES`,
  `NEXT`, and artifact paths. The full Markdown report remains at
  `runs/<run-id>/FINAL.md`.
- Every `write_file` action streams a unified diff with a line-number gutter and
  `+`/`-` counts as soon as the tool applies it. Fenced code blocks in the final
  report are rendered with a language label and line numbers instead of flat
  dim text.
- Colours are disabled automatically for non-TTY output, `NO_COLOR`, and
  `TERM=dumb`. Set `TAPPLACK_ASCII=1` to force ASCII borders; `TAPPLACK_UNICODE=1`
  forces Unicode box drawing.

## Architecture

- `src/config/tapplack.config.ts` — global JSON config, masking, env mapping.
- `src/config/company.config.ts` — builds the runtime config, agent map, skill registry.
- `src/skills/` — third-party skill loader (`SKILL.md` discovery, frontmatter parsing, registry).
- `src/cli/` — command routing, config commands, skill commands, slash suggestions,
  and the terminal diff/code renderer.
- `src/core/intent.ts` — local intent gate (chat / meta / question / vague / task).
- `src/core/quick-answer.ts` — one-call, tool-free answer path for questions.
- `src/core/orchestrator.ts` — single-agent and config-driven multi-agent workflow plus checkpoints.
- `src/core/agent.ts` — provider-agnostic tool-calling loop.
- `src/providers/` — Gemini / Anthropic / OpenAI-compatible adapters with
  fallback and retry.
- `src/prompts/` — the single source of truth for system and role prompts.
- `src/tools/` — workspace-confined file and command tools.

Run the dependency-free checks with:

```bash
pnpm test
```