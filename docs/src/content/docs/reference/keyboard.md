---
title: Keyboard shortcuts
description: Every key binding for the session, input bar, tabs, config editor, and menu.
---

The TUI reads keys directly, so these bindings are consistent regardless of your shell's readline
configuration.

## Session and views

| Key | Action |
| --- | --- |
| <kbd>Tab</kbd> | Next view. |
| <kbd>Shift+Tab</kbd> | Previous view. |
| <kbd>1</kbd>–<kbd>6</kbd> | Jump to MAIN, EXECUTION, APPROVAL, LOGS, CONFIG, MENU. |
| <kbd>PgUp</kbd> | Scroll the active view up (older). |
| <kbd>PgDn</kbd> | Scroll the active view down (newer). |
| <kbd>Ctrl+G</kbd> | Open the menu. |
| <kbd>Ctrl+C</kbd> | Abort a running task; otherwise clear the input. |
| <kbd>Ctrl+D</kbd> | Send `/exit`. |
| <kbd>Esc</kbd> | Close the slash list or clear suggestions. |

View order is MAIN → EXECUTION → APPROVAL → LOGS → CONFIG → MENU → MAIN.

## Input bar

| Key | Action |
| --- | --- |
| <kbd>Enter</kbd> | Send, or accept the highlighted completion. |
| <kbd>Shift+Enter</kbd> | Insert a newline. |
| <kbd>Alt+Enter</kbd> | Insert a newline (works almost everywhere). |
| <kbd>Ctrl+J</kbd> | Insert a newline. |
| <kbd>Tab</kbd> | Complete the slash command or accept the suggestion. |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move between lines, then through history. |
| <kbd>←</kbd> / <kbd>→</kbd> | Move the cursor. |
| <kbd>Home</kbd> / <kbd>Ctrl+A</kbd> | Start of the current line. |
| <kbd>End</kbd> / <kbd>Ctrl+E</kbd> | End of the current line. |
| <kbd>Delete</kbd> | Delete forward. |
| <kbd>Backspace</kbd> | Delete backward. |

History keeps the last 200 entries and skips consecutive duplicates. Up and down move within a
multi-line draft first; history is reached from the first and last line.

## Slash completion popup

When the suggestion list is open:

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move the highlight. |
| <kbd>Tab</kbd> | Accept the highlighted row. |
| <kbd>Enter</kbd> | Accept a partial command, or run a complete one. |
| <kbd>Esc</kbd> | Close the list without clearing the line. |

## CONFIG tab

| Key | Action |
| --- | --- |
| <kbd>←</kbd> / <kbd>→</kbd> | Previous / next section (providers, agents, runtime). |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Previous / next row. |
| <kbd>Enter</kbd> | Edit the selected value. |
| <kbd>Esc</kbd> | Cancel the field edit, or leave the tab. |
| <kbd>s</kbd> | Save to disk. |
| <kbd>r</kbd> | Reload from disk. |
| <kbd>q</kbd> | Back to MAIN. |
| <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> | Change view. |

While the tab is open, the input bar shows `(idle)`; only `s` writes the file.

## MENU

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move the selection. |
| <kbd>Enter</kbd> | Open the selected view. |
| <kbd>1</kbd>–<kbd>6</kbd> | Jump directly. |
| <kbd>Esc</kbd> | Close the menu. |
| <kbd>Ctrl+C</kbd> | Close the menu. |

## Approval prompt

| Key | Action |
| --- | --- |
| `y` / `yes` / `a` / `auto` + <kbd>Enter</kbd> | Apply the exact action. |
| `n` / anything else + <kbd>Enter</kbd> | Keep it pending for `/apply`. |

The default is no.

## Non-TTY fallback

When the TUI is disabled (`TAPPLACK_NO_TUI=1`, `TERM=dumb`, or a non-TTY), the input bar and these
bindings do not apply. Line editing is handled by the terminal's readline, and Tab completion for
slash commands still works where the terminal supports it.

## Next

- [Interactive session](/guides/session/) — what each view shows.
- [Slash commands](/reference/slash-commands/) — the commands these keys complement.
