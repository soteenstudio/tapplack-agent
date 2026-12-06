---
title: Quickstart
description: Set a key, start a session, run a task, and find the artifacts.
---

This walks through the shortest useful path: configure one provider, run one task, then read the
output.

## 1. Set a provider key

```bash
tapplack config key gemini
```

Paste the key when prompted. It is masked and stored in `~/.tapplack/config.json`.

If you would rather not store a key in the file, export it instead:

```bash
export GEMINI_API_KEY="your-key"
```

On Windows PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-key"
```

## 2. Check readiness

```bash
tapplack status
```

`status` lists the active agents and their provider chains, marking any provider with no key. Fix
anything marked before continuing. `tapplack doctor` prints the same information plus paths and
runtime limits.

## 3. Start a session

```bash
tapplack
```

You get a session banner showing the workspace, config path, mode, provider routing, and the
active agents. Then you get a prompt.

<figure class="tui-window">
  <figcaption>
    <span class="tui-window__title">tapplack — READY</span>
  </figcaption>
  <a class="tui-window__link" href="/images/tui/session-ready.png" target="_blank" rel="noreferrer">
    <img
      src="/images/tui/session-ready.png"
      alt="The Tapplack interactive session in the READY state, with a task typed into the input bar."
      width="1108"
      height="544"
      decoding="async"
    />
  </a>
</figure>

Type a concrete task:

```text
Create a small CLI that validates JSON files and exits non-zero on invalid input.
```

Press <kbd>Enter</kbd>. The intent gate decides what to do:

- A greeting or a vague one-word message is answered locally, without a model call.
- A question gets a single short answer.
- A concrete task runs the configured workflow and writes artifacts.

While a run is active the TUI shows progress, tool activity, and token usage. When it finishes, the
final report is printed and saved.

## 4. Run a one-shot task

You do not need the REPL for a single task:

```bash
tapplack start "add a --strict flag to the JSON validator and update its tests"
```

To skip the intent gate and always run the workflow, use `--force`:

```bash
tapplack start --force "summarize the files in workspace"
```

Any bare argument after `tapplack` is treated as a one-shot task too:

```bash
tapplack "list the TypeScript files in workspace and describe them"
```

## 5. Find the output

Every run gets its own directory:

```text
runs/<run-id>/
  FINAL.md          # the report to read first
  run.json          # structured summary: stages, tokens, latencies, errors
  01-ceo.md         # per-stage Markdown (multi-agent mode)
  01-ceo.json       # per-stage structured record
  ...
```

Start with `FINAL.md`. `run.json` is the machine-readable version. Files the agent wrote are in
`workspace/`.

Interactive sessions also write a transcript to `runs/sessions/<session-id>.md`.

## A minimal real task

From a folder containing something you want changed:

```bash
cd ~/projects/my-app
tapplack
```

Then:

```text
Read package.json, add a "typecheck" script that runs tsc --noEmit,
and run it to confirm it passes.
```

The default assistant has the full tool set, including `read_file`, `write_file`, `list_dir`, and
`run_command`. It will read, edit, and run the check inside `workspace/` (your launch directory's
`workspace/` subfolder by default — see [Workspace and runs](/guides/safety/#workspace-confinement)).

## Useful first commands

| Command | What it does |
| --- | --- |
| `/help` | List REPL commands. |
| `/status` | Show provider routing. |
| `/history` | Show past task outcomes and reasons. |
| `/logs` | Open the log view and scroll it. |
| `/config` | Open the interactive config editor. |
| `/skills` | List skills and agent bindings. |
| `/exit` | Leave the session. |

See [Slash commands](/reference/slash-commands/) for the full list.

## Next

- [Interactive session](/guides/session/) — learn the TUI tabs and input bar.
- [Running tasks](/guides/tasks/) — control intent, retries, and cancellation.
- [Human approval](/guides/approval/) — review writes and commands before they happen.
