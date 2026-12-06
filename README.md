# Tapplack Agent

Tapplack Agent is a terminal tool for running AI-assisted software tasks. You give it a task, it
runs a configured agent with a small set of file and command tools inside a workspace, and it saves
the result in `runs/`.

```text
tapplack start "create a small CLI that validates JSON files"
```

It ships with one agent by default and can run a multi-agent pipeline if you turn that on. Provider
chains can fall back between Gemini, Anthropic, OpenAI, Groq, OpenRouter, Together, Mistral,
DeepSeek, and Ollama. File writes and commands can require your approval first. Every run leaves a
Markdown report and a JSON summary.

## Install

You need Node.js 20 or newer.

```bash
npm install -g @tapplack-ai/tapplack-agent
tapplack config key gemini
tapplack start "add input validation to the JSON parser"
```

To run it from a checkout:

```bash
pnpm install
pnpm run setup
```

## Docs

Usage docs live in `docs/`, an Astro + Starlight site.

- Hosted: <https://tapplack-docs.vercel.app>
- Local:

```bash
cd docs
pnpm install --ignore-workspace
pnpm dev
```

## Development

```bash
pnpm install
pnpm start          # run from source
pnpm test           # self-test
pnpm build          # typecheck and bundle to dist/
```

The CLI entrypoint is `src/index.ts`. Commands are implemented in `src/cli/main.ts`. Config is read
from `~/.tapplack/config.json` unless `TAPPLACK_CONFIG` points somewhere else.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
