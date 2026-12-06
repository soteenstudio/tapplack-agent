# Tapplack Agent

A terminal command center for software tasks. Tapplack Agent runs a configurable AI agent with real
tools inside a confined workspace and leaves readable Markdown/JSON artifacts behind every run.

```text
tapplack start "create a small CLI that validates JSON files"
```

- One agent by default; a multi-agent pipeline when you opt in.
- Provider fallback across Gemini, Anthropic, OpenAI, Groq, OpenRouter, Together, Mistral, DeepSeek,
  and local Ollama.
- Confined file tools, a command whitelist, and optional human approval before writes and commands.
- Every run recorded in `runs/` with a final report and a machine-readable summary.

## Install

Requires **Node.js 20 or newer**.

```bash
npm install -g @tapplack-ai/tapplack-agent
tapplack config key gemini
tapplack start "add input validation to the JSON parser"
```

From a checkout:

```bash
pnpm install
pnpm run setup
```

## Documentation

Full usage documentation lives on the web, not in this README:

- Hosted docs: <https://tapplack-docs.vercel.app>
- Source: [`docs/`](docs/) — an Astro + Starlight site

Run the docs locally:

```bash
cd docs
pnpm install --ignore-workspace
pnpm dev
```

The docs cover installation, the interactive session, tasks, providers, agents, workflows, skills,
approval, configuration, safety, runs, troubleshooting, the CLI, slash commands, the config schema,
environment variables, and keyboard shortcuts.

## Development

```bash
pnpm install
pnpm start          # run from source
pnpm test           # self-test
pnpm build          # typecheck + bundle to dist/
```

The CLI entrypoint is `src/index.ts`; the command implementation is in `src/cli/main.ts`.
Configuration lives at `~/.tapplack/config.json` (override with `TAPPLACK_CONFIG`).
