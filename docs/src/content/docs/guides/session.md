---
title: Interactive session
description: Use the full-screen TUI — tabs, input bar, logs, config editor, and menu.
---

Running `tapplack` with no task opens an interactive session. On a real terminal it uses a
full-screen TUI; piped or non-TTY runs fall back to plain appended output.

## Starting a session

```bash
tapplack            # interactive
tapplack start      # same thing
```

On startup the session prints a header with the workspace, config path, mode, provider routing, and
the active agents. A new session transcript is created under `runs/sessions/`.

## The TUI at a glance

The viewport is fixed. Updates repaint the same screen instead of scrolling, so output never piles
up. Top to bottom you see:

1. A banner or compact tab bar.
2. The active view.
3. A status bar: provider, model, tokens, execution phase, and the latest temporary error path.
4. The input bar, always in the same row.
5. A hint bar.

When the terminal is too small for the banner, the banner is dropped and the compact tab bar is
kept, so content is never pushed off-screen.

## Tabs

| Tab | What it shows |
| --- | --- |
| **MAIN** | Chat and task output. This is where you type. |
| **EXECUTION** | Live tool and command runner activity. |
| **APPROVAL** | The pending human-gate action, with a preview. |
| **LOGS** | Scrollable log and temporary error inspector. |
| **CONFIG** | An in-terminal editor for providers, agents, runtime, and features. |
| **MENU** | A shortcut / view picker. |

Switch tabs with <kbd>Tab</kbd> and <kbd>Shift+Tab</kbd>, or jump directly with <kbd>1</kbd>–<kbd>6</kbd>.
You can also use `/view <tab>`, `/next`, and `/prev`.

## Typing and editing

The input bar is a real line editor, not a readline passthrough, so multitasking output never
corrupts what you are typing.

| Key | Action |
| --- | --- |
| <kbd>Enter</kbd> | Send the line (or accept the highlighted slash command). |
| <kbd>Shift+Enter</kbd> / <kbd>Alt+Enter</kbd> | Insert a newline. |
| <kbd>Tab</kbd> | Complete a slash command or accept the highlighted suggestion. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move between lines, then through input history. |
| <kbd>←</kbd> / <kbd>→</kbd> | Move the cursor. |
| <kbd>Home</kbd> / <kbd>Ctrl+A</kbd> | Start of the current line. |
| <kbd>End</kbd> / <kbd>Ctrl+E</kbd> | End of the current line. |
| <kbd>Ctrl+J</kbd> | Insert a newline. |
| <kbd>Backspace</kbd> / <kbd>Delete</kbd> | Delete around the cursor. |
| <kbd>PgUp</kbd> / <kbd>PgDn</kbd> | Scroll the active view. |
| <kbd>Ctrl+G</kbd> | Open the menu. |
| <kbd>Ctrl+C</kbd> | Abort a running task, cancel a config edit, or clear the input. |
| <kbd>Ctrl+D</kbd> | Send `/exit` and leave. |
| <kbd>Esc</kbd> | Close the slash list or clear suggestions. |

History keeps the last 200 entries and skips consecutive duplicates.

## Slash completion

Type `/` and a suggestion list appears. <kbd>↑</kbd>/<kbd>↓</kbd> move the highlight,
<kbd>Tab</kbd> accepts, <kbd>Enter</kbd> runs a complete command or accepts a partial one, and
<kbd>Esc</kbd> closes the list without clearing your text. Subcommands complete too, for example
`/config se` → `/config set `.

<figure class="tui-window">
  <figcaption>
    <span class="tui-window__title">tapplack — /help</span>
  </figcaption>
  <a class="tui-window__link" href="/images/tui/session-help.png" target="_blank" rel="noreferrer">
    <img
      src="/images/tui/session-help.png"
      alt="The slash command suggestion list open above the input bar, showing /help and related commands."
      width="1108"
      height="544"
      decoding="async"
    />
  </a>
</figure>

See [Slash commands](/reference/slash-commands/) for the full catalogue.

## The CONFIG tab

The CONFIG tab is an editor for the global JSON file, grouped into **providers**, **agents**,
**runtime**, and **features**. The features section exposes learning, skill creation, delegation and
intervention settings, including `features.skillCreation.enabled`,
`features.delegation.enabled`, `features.delegation.maxCalls`, and
`features.intervention.enabled`.

| Key | Action |
| --- | --- |
| <kbd>←</kbd> / <kbd>→</kbd> | Move between sections. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move between rows. |
| <kbd>Enter</kbd> | Edit the selected value. |
| <kbd>Esc</kbd> | Cancel the field edit, or leave the tab. |
| `s` | Save to disk. |
| `r` | Reload from disk. |
| `q` | Back to MAIN. |

While the tab is open the input bar shows `(idle)`. Actual edits happen in the field editor, and
only `s` writes the file. Settings changed here take effect on the next task or when the REPL
reloads its config.

For scripting and dotted-key edits, use `tapplack config` instead — see
[Configuration](/guides/configuration/).

## Logs and error inspection

The LOGS tab keeps a ring buffer of everything the session emitted, with levels (`debug`, `info`,
`warn`, `error`, `success`).

- Scroll with <kbd>PgUp</kbd>/<kbd>PgDn</kbd> or `/logs up`, `/logs down`.
- Jump to the ends with `/logs top` and `/logs bottom`.
- Use `/logs` to open the tab.

When a provider or tool failure occurs, the diagnostic is saved under `runs/error-logs/` (or
`runtime.errorLogsDir`) and the status bar shows the path. The log line includes the path so you can
open it later.

## The menu

<kbd>Ctrl+G</kbd> or `/menu` opens a modal picker of views and shortcuts. Move with the arrow keys
and press <kbd>Enter</kbd>, or press <kbd>1</kbd>–<kbd>6</kbd> to jump. <kbd>Esc</kbd> closes it.

## Non-TTY behavior

The full-screen TUI is enabled only when all of these are true:

- stdin and stdout are a TTY,
- `TAPPLACK_NO_TUI` is not `1`,
- `TERM` is not `dumb`.

Otherwise commands still work, but output is appended as snapshots instead of repainting a
viewport. This is what you get in CI, when piping output, or inside some IDE terminals. To force it
off:

```bash
TAPPLACK_NO_TUI=1 tapplack
```

Color and Unicode also degrade gracefully. Set `NO_COLOR` to disable color, `TAPPLACK_ASCII=1` to
force ASCII output, or `TAPPLACK_UNICODE=1` to force Unicode.

## Session memory

Each interactive session writes a Markdown transcript to `runs/sessions/<session-id>.md`. Within a
session, prior turns and task outcomes are carried into later prompts as context, so follow-ups like
"now add tests" refer to the previous work. A fresh `tapplack` starts a fresh session.

## Next

- [Running tasks](/guides/tasks/) — what happens after you press Enter.
- [Keyboard shortcuts](/reference/keyboard/) — the complete key table.
- [Slash commands](/reference/slash-commands/) — every command and subcommand.
