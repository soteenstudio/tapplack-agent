# Tapplack Agent

An open-source agent for software tasks: one agent by default, a multi-agent pipeline when you need one, and nearly everything configurable from a single JSON file.

Tapplack Agent runs in your terminal against a local workspace using scoped file and command tools, writing run artifacts to `runs/`.

```text
tapplack start "create a small CLI that validates JSON files"
```

It defaults to a single agent and scales to a multi-agent pipeline when enabled. Provider chains support automatic fallback across Gemini, Anthropic, OpenAI, Groq, OpenRouter, Together, Mistral, DeepSeek, and Ollama. File mutations and shell commands can be gated behind interactive approval prompts. Each execution outputs a Markdown report and a JSON summary.

## Install

Requires Node.js 20+.

```bash
npm install -g @tapplack-ai/tapplack-agent
tapplack config key gemini
tapplack start "add input validation to the JSON parser"
```

## Docs

Documentation lives in `docs/` (Astro + Starlight).

- Hosted: <https://tapplack-docs.vercel.app>
- Local:

```bash
cd docs
pnpm install --ignore-workspace
pnpm dev
```

## Contributing

Want to run from source, inspect the codebase, or submit a pull request? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0. Full license terms are in [LICENSE](LICENSE), and attribution details are in [NOTICE](NOTICE).