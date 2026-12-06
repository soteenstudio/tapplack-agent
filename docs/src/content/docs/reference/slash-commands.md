---
title: Slash commands
description: Every in-session command, its subcommands, and when to use it.
---

Slash commands work in the interactive session. Type `/` and Tab completes commands and
subcommands. Anything that is not a slash command is sent to the intent gate as a task or question.

## Command index

| Command | Description | Subcommands |
| --- | --- | --- |
| `/help` | List commands. | — |
| `/status` | Provider routing and readiness. | — |
| `/config` | Open the interactive editor, or access config non-interactively. | `show`, `get`, `set`, `menu`, `skill`, `key`, `edit`, `init`, `path` |
| `/skills` | List skills and bind them to agents. | `list`, `show`, `attach`, `detach`, `mode`, `add`, `remove`, `help` |
| `/apply` | Apply or manage the pending human-gate action. | `status`, `cancel`, `help` |
| `/view` | Switch the TUI page. | `main`, `execution`, `approval`, `logs`, `config`, `menu` |
| `/logs` | Open the log inspector or scroll it. | `top`, `bottom`, `up`, `down` |
| `/menu` | Interactive view/shortcut menu. | — |
| `/next` | Next TUI page. | — |
| `/prev` | Previous TUI page. | — |
| `/history` | Show task outcomes. | `clear` |
| `/force` | Bypass the intent gate and run a task. | — |
| `/exit` | Quit. | — |
| `/quit` | Quit. | — |

## `/help`

Prints the command list and a one-line reminder of the intent gate and Tab completion.

## `/status`

Prints the same routing view as `tapplack status`: active agents, provider chains, and which
providers are ready. Use it after changing a provider or dropping a key in.

## `/config`

With no arguments, opens the interactive editor. In the full-screen TUI this switches to the
CONFIG tab; otherwise it opens a line-based menu.

Non-interactive forms proxy to the CLI:

```text
/config show
/config get agents.assistant
/config set mode multi
/config set agents.assistant.fallback anthropic,openrouter
/config key              (opens masked key entry in the menu)
/config edit             (opens the file in an editor)
/config init [--force]
/config path
```

After a mutating command the session reloads its in-memory config before the next task. `/config
key` without arguments and `/config edit` are redirected to the menu because they need terminal
state the REPL does not own.

## `/skills`

```text
/skills                          list skills, modes, and agent pins
/skills show <id>                print one skill
/skills attach <agent> <id>      pin
/skills detach <agent> <id>      unpin
/skills mode <agent> <mode>      off | manual | auto
/skills add <id> --path <p>      register a file/dir
/skills add <id> --instructions "..."
/skills remove <id>
/skills help
```

Setting `manual` also turns `autoApply` off; `auto` turns it on. Changes write to the global JSON
immediately and reload the session config.

## `/apply`

```text
/apply           apply the pending action
/apply status    inspect it, with a preview
/apply cancel    discard it
/apply help
```

If nothing is pending, it explains how to create one (`autoApply: false`, then run a task). See
[Human approval](/guides/approval/).

## `/view`

```text
/view main
/view execution
/view approval
/view logs
/view config
/view menu
```

Equivalent to the number keys and the tabs. See [Interactive session](/guides/session/).

## `/logs`

```text
/logs            open the log view
/logs top        oldest line
/logs bottom     newest line
/logs up         scroll to older lines
/logs down       scroll to newer lines
```

The log inspector includes levels and the paths of temporary error logs.

## `/menu`

Opens the modal menu: views and shortcuts. Arrow keys move, Enter selects, `1`–`6` jump, Esc
closes. <kbd>Ctrl+G</kbd> does the same.

## `/next` and `/prev`

Cycle the view order: MAIN → EXECUTION → APPROVAL → LOGS → CONFIG → MENU → MAIN.

## `/history`

```text
/history          show task outcomes (success / failed / pending + reason)
/history clear    reset the history
```

Outcomes are also carried into later prompts as context.

## `/force`

```text
/force <task>
```

Runs the task as work, bypassing the intent gate. Use it when a concrete task is worded tersely and
would otherwise be classified as vague.

## `/exit` and `/quit`

Leave the session. The transcript stays in `runs/sessions/`. <kbd>Ctrl+D</kbd> sends `/exit`.

## Completion behavior

- Type `/` to see all commands.
- Type a prefix such as `/co` to filter.
- After a space, subcommands are offered.
- <kbd>Tab</kbd> accepts the highlighted row.
- <kbd>Enter</kbd> runs a complete command, or accepts a partial one.
- <kbd>↑</kbd>/<kbd>↓</kbd> move the highlight.
- <kbd>Esc</kbd> closes the list without clearing the line.

## Next

- [CLI commands](/reference/cli/) — the shell commands.
- [Keyboard shortcuts](/reference/keyboard/) — every key binding.
- [Interactive session](/guides/session/) — the views in detail.
