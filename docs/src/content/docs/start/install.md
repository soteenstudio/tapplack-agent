---
title: Install
description: Install Tapplack Agent globally, add a provider key, and verify the CLI.
---

Tapplack Agent is a Node.js CLI. It needs **Node.js 20 or newer**. Install it globally, or run it
from a checkout if you want to modify it.

## Requirements

| Requirement | Notes |
| --- | --- |
| Node.js | `>= 20` (LTS recommended) |
| A terminal | Any modern terminal. The full-screen TUI works best on a real TTY. |
| A provider | At least one API key, or a local [Ollama](https://ollama.com) server. |

Check your Node version:

```bash
node --version
```

## Install from npm

```bash
npm install -g @tapplack-ai/tapplack-agent
```

This installs the `tapplack` command. Verify it:

```bash
tapplack --version
```

:::tip[Using pnpm]
`pnpm add -g @tapplack-ai/tapplack-agent` works the same way. If you use pnpm, make sure the global
bin directory is on your `PATH` (`pnpm setup` prints the line to add).
:::

## Install from source

Use this if you are developing or want to pin to a checkout.

```bash
git clone https://github.com/soteenstudio/atma-agent.git
cd atma-agent
pnpm install
pnpm run setup   # builds the bundle, then runs pnpm link --global
```

`pnpm run setup` runs `pnpm install`, builds `dist/index.js`, and links `tapplack` globally. After
that the command behaves like the npm install.

To work on the documentation site instead, see [the docs package](/start/install/#documentation-site).

## Add a provider key

Tapplack reads its settings from a single global JSON file. On first use it creates
`~/.tapplack/config.json` (on Windows: `%USERPROFILE%\.tapplack\config.json`). The file contains no
secrets until you add them.

Set a key with the dedicated command, which uses masked input:

```bash
tapplack config key gemini
```

`gemini` is only an example. The supported providers are `gemini`, `anthropic`, `openai`, `groq`,
`openrouter`, `together`, `mistral`, `deepseek`, and `ollama`. Run `tapplack status` to see which
providers are ready.

You can also provide keys through environment variables (`GEMINI_API_KEY`,
`ANTHROPIC_API_KEY`, …). Explicit environment variables win over the JSON file. See
[Environment variables](/reference/environment/).

:::caution[Using a local model]
Ollama needs no API key. Start it locally and make sure the model named in your config is pulled:

```bash
ollama serve
ollama pull qwen2.5:7b-instruct
```

The default Ollama base URL is `http://localhost:11434/v1`.
:::

## First-run check

Run the diagnostics command:

```bash
tapplack doctor
```

It prints the active config path, workspace and runs directories, the agent pipeline, and the
provider readiness for the active agents. If a provider is missing a key it is marked, and the
command tells you how to fix it.

You can also inspect the configuration without starting a session:

```bash
tapplack config show     # masked summary
tapplack config path     # print the active config path
```

## Where things live

| Path | Purpose |
| --- | --- |
| `~/.tapplack/config.json` | Global configuration (override with `TAPPLACK_CONFIG`). |
| `~/.tapplack/skills/<id>/SKILL.md` | User-level skill packs discovered at startup. |
| `<cwd>/.tapplack/skills/<id>/SKILL.md` | Project-level skill packs. |
| `./workspace` | The only directory agents may read and write (configurable). |
| `./runs` | Run artifacts and session transcripts (configurable). |

All paths are relative to the directory you launch `tapplack` from, unless configured otherwise.

## Documentation site

The docs live in the `docs/` directory as a standalone [Astro](https://astro.build) +
[Starlight](https://starlight.astro.build) package. To run them locally:

```bash
cd docs
pnpm install --ignore-workspace
pnpm dev
```

`pnpm build` produces a static site in `docs/dist`, which can be deployed to Vercel or any static
host.

## Upgrade

For a global npm install:

```bash
npm update -g @tapplack-ai/tapplack-agent
```

For a source checkout, pull and rebuild:

```bash
git pull
pnpm run setup
```

Your config file is outside the repository, so upgrading never touches your settings.

## Next

- [Quickstart](/start/quickstart/) — run your first task.
- [Configuration](/guides/configuration/) — point the agent at your providers and agents.
