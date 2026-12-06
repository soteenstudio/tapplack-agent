# Contributing to Tapplack Agent

This guide covers local setup, the commands we use, the conventions that keep the build clean, and how a change reaches a release. Tapplack Agent is Apache-2.0 licensed; see [LICENSE](LICENSE) and [NOTICE](NOTICE).

## Prerequisites

- **Node.js 20 or newer.** CI runs on Node.js 22.
- **pnpm 12.23.0.** The exact version is pinned in `package.json` under `packageManager`, so Corepack or `pnpm/action-setup` picks it up automatically.
- A terminal with a real TTY if you want to exercise the full-screen TUI. Piped and non-TTY runs fall back to plain output.
- At least one provider key, or a local Ollama server, only if you want to run real tasks. The test suite uses a stub provider and needs no key.

## Set up a checkout

```bash
git clone https://github.com/soteenstudio/tapplack-agent.git
cd tapplack-agent
pnpm install
```

Two ways to run the CLI from the checkout:

```bash
pnpm start                 # run src/index.ts directly through tsx
pnpm run setup             # install, build dist/index.js, then pnpm link --global
```

`pnpm start` is enough for most changes. Use `pnpm run setup` only when you want `tapplack` on your `PATH` or need to test the bundled build. To re-link after changing code, run `pnpm run link`.

Configuration lives outside the repo at `~/.tapplack/config.json` (`%USERPROFILE%\.tapplack\config.json` on Windows). `TAPPLACK_CONFIG` overrides that path. Add a key with `tapplack config key gemini` or set `GEMINI_API_KEY` in your environment. Never commit keys or a filled config file.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm start` | Run `src/index.ts` through `tsx`. |
| `pnpm dev` | Same, with watch mode. |
| `pnpm tapplack` | Alias for `pnpm start`. |
| `pnpm test` | Run the dependency-free self-test in `scripts/selftest.ts`. |
| `pnpm typecheck` | `tsc --noEmit` with the strict config in `tsconfig.json`. |
| `pnpm build:fast` | Bundle with `tsdown` without type-checking. |
| `pnpm build` | Type-check, then bundle to `dist/index.js`. |
| `pnpm run link` | Build and link `tapplack` globally. |
| `pnpm run setup` | `pnpm install`, then `pnpm run link`. |
| `pnpm clean` | Remove `dist/`. |
| `pnpm license:headers` | Install the license header on every `src/**/*.ts` file. |

## Project layout

```
src/
  index.ts              CLI entrypoint with the shebang
  types.ts              shared types used across modules
  cli/                  commands, slash commands, reports, TUI, config editor
  config/               config load/save, env overrides, company defaults
  core/                 agent loop, intent gate, orchestrator, quick answers
  prompts/              system prompt and role prompts
  providers/            provider adapters and factory
  skills/               skill registry and resolution
  tools/                file, delete, command, web tools and safety rules
  ui/theme.ts           terminal colors, banner, boxes, badges
  utils/                errors, JSON helpers, logger, retry
scripts/selftest.ts     self-test suite
bin/tapplack.mjs        installed launcher (prefers dist, falls back to tsx)
docs/                   Astro + Starlight documentation site
.github/workflows/      release workflow
```

`src/index.ts` is only an entrypoint. Command behavior belongs in `src/cli/`, runtime behavior in `src/core/`, and tool implementations in `src/tools/`.

## Code conventions

- The project is ESM with `"type": "module"` and TypeScript `NodeNext`. Relative imports use a `.js` extension even though the source file is `.ts`, for example `import { executeTool } from '../tools/index.js'`.
- Use `import type` for type-only imports. `verbatimModuleSyntax` is enabled.
- `tsconfig.json` is strict: `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, and `noImplicitOverride` are on. Handle possibly undefined values instead of asserting them away.
- Target Node.js 20 syntax. Do not add dependencies to the runtime unless the feature cannot be done with the current tool set.
- Every TypeScript file in `src/` carries this header:

  ```
  /*
   * Copyright 2025-2026 SoTeen Studio
   *
   * Licensed under the Apache License, Version 2.0 (the "License")
   * you may not use this file except in compliance with the License.
   * You may obtain a copy of the License at
   *
   * http://www.apache.org/licenses/LICENSE-2.0
   */
  ```

  Run `pnpm license:headers` after adding or renaming files. It removes any older license header, including the short `// Copyright ...` / `// SPDX-License-Identifier: Apache-2.0` pair, and installs the block above. Documentation comments are preserved, and the command is safe to run repeatedly. In files with a shebang, the header goes on the line after it.
- Do not add the short SPDX header to other files. Only `src/**/*.ts` carries a license header; files elsewhere in the project carry none.
- Keep secrets out of the repository. Provider keys go in the global config or environment variables, and `.env` is gitignored.
- `workspace/` is the only directory agents may write to, and `runs/` holds artifacts. Both are gitignored. Do not widen the command whitelist or workspace boundary in `src/tools/safety.ts` without a clear safety reason.
- New runtime behavior gets a matching assertion in `scripts/selftest.ts` where possible. The suite must stay dependency-free and runnable without an API key.

## Tests and manual checks

Run `pnpm test` before opening a pull request. The suite covers workspace confinement, the command whitelist, file tools, retry and backoff, the agent tool loop through a stub provider, orchestrator plan parsing, TUI state, and config loading.

For changes that touch the interface, also check:

- `pnpm start` in a real terminal, so the full-screen TUI renders.
- A piped or non-TTY invocation, so the plain fallback still works.
- A real task with one configured provider, if you changed provider or agent routing.

## Working on the docs

The site is a standalone Astro + Starlight package under `docs/`. It is deployed to Vercel through `vercel.json`.

```bash
cd docs
pnpm install --ignore-workspace
pnpm dev
```

`pnpm build` writes the static site to `docs/dist`.

- English pages live in `docs/src/content/docs/`. Indonesian pages live in `docs/src/content/docs/id/` and keep the same structure.
- When you edit a page, update both languages. Indonesian internal links are prefixed with `/id`, and code blocks, commands, JSON keys, and config keys are never translated.
- UI strings that Starlight renders live in `docs/src/content/i18n/id.json`. Sidebar labels and their `translations` are in `docs/astro.config.mjs`.
- Theme changes go in `docs/src/styles/custom.css`. Screenshots go in `docs/public/images/tui/`, cropped so no desktop window chrome or secret is visible.

Docs-only pushes do not trigger an npm release.

## Branches, commits, and releases

`main` is the release branch. Work on a feature branch and open a pull request; do not push directly to `main`. Keep changes focused and write short commit messages in the imperative mood, for example `docs: refresh tagline and drop source-install sections`.

A push to `main` starts the release workflow only when it changes `src/**`, `bin/**`, `package.json`, `pnpm-lock.yaml`, `tsdown.config.ts`, or `tsconfig.json`. The workflow installs with `pnpm install --frozen-lockfile`, runs `pnpm test` and `pnpm build`, then publishes.

A few release details matter when you prepare a change:

- Versions are `v0.<year>.<n>`, computed from existing tags. Do not bump `version` in `package.json` and do not create release tags yourself.
- Publishing uses npm Trusted Publishing with OIDC. The publisher registered on npmjs.com must match the current repository name and `.github/workflows/release.yml`. After a repository rename it has to be updated there, otherwise npm cannot authenticate and publish fails with `ENEEDAUTH`. As a fallback, the `NPM_TOKEN` secret can hold a granular npm publish token.
- The CI job installs npm 11.5.1 or newer because older bundled npm versions cannot use trusted publishing.
- If you changed dependencies, commit the updated `pnpm-lock.yaml` in the same pull request.
- A release can also be started manually from the Actions tab with `workflow_dispatch`.

## Pull request checklist

- [ ] Branch is off `main` and the change is focused.
- [ ] `pnpm test` and `pnpm build` pass locally.
- [ ] `pnpm license:headers` has been run and new files carry the license header.
- [ ] Docs are updated in both English and Indonesian when behavior changed.
- [ ] No keys, `.env`, `runs/`, `workspace/`, or build output is included.
- [ ] `pnpm-lock.yaml` is updated if dependencies changed.

## Reporting a problem

Open an issue with the command you ran, the Node.js and pnpm versions, your OS and terminal, and the relevant part of `runs/`. Redact provider keys, account URLs, and any prompt content you do not want public. State whether `pnpm test` passes on your checkout.

## License

Apache-2.0. By contributing, you agree that your contribution is licensed under the same terms. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
