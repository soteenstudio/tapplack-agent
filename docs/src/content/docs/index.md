---
title: Tapplack Agent
description: Usage documentation for Tapplack Agent — a terminal command center for AI-assisted software tasks.
template: splash
hero:
  tagline: A terminal command center for software tasks. One configurable agent by default, a multi-agent pipeline when you ask for one, real tools inside a confined workspace, and Markdown/JSON artifacts you can actually read.
  actions:
    - text: Install
      link: /start/install/
      icon: right-arrow
      variant: primary
    - text: Quickstart
      link: /start/quickstart/
      icon: rocket
      variant: minimal
---

<p class="tapplack-lead">
Tapplack Agent runs in your terminal. You describe a task, it plans and executes with a small,
auditable tool set, then writes the result to <code>runs/</code>. Everything is configured from a
single JSON file at <code>~/.tapplack/config.json</code> — providers, agents, models, skills,
limits, and whether actions need your approval.
</p>

<div class="tapplack-grid">
  <a class="tapplack-card" href="/start/install/">
    <span class="tapplack-card__kicker">01 · START</span>
    <strong>Install and link</strong>
    <span>Get the CLI on your machine, add a provider key, and verify it works.</span>
  </a>
  <a class="tapplack-card" href="/start/quickstart/">
    <span class="tapplack-card__kicker">02 · START</span>
    <strong>First task</strong>
    <span>Run the interactive session, send a task, and find the artifacts it produced.</span>
  </a>
  <a class="tapplack-card" href="/guides/tasks/">
    <span class="tapplack-card__kicker">03 · GUIDE</span>
    <strong>Running tasks</strong>
    <span>One-shot runs, the REPL, the intent gate, retries, and cancellation.</span>
  </a>
  <a class="tapplack-card" href="/guides/workflows/">
    <span class="tapplack-card__kicker">04 · GUIDE</span>
    <strong>Multi-agent workflows</strong>
    <span>Turn the single assistant into a sequential CEO → CTO → engineer → QA pipeline.</span>
  </a>
  <a class="tapplack-card" href="/guides/approval/">
    <span class="tapplack-card__kicker">05 · GUIDE</span>
    <strong>Human approval</strong>
    <span>Hold file writes and commands until you review and apply the exact action.</span>
  </a>
  <a class="tapplack-card" href="/reference/cli/">
    <span class="tapplack-card__kicker">06 · REFERENCE</span>
    <strong>CLI and config</strong>
    <span>Every command, slash command, config key, environment variable, and shortcut.</span>
  </a>
</div>

<div class="tapplack-install">

```bash
npm install -g @tapplack-ai/tapplack-agent
tapplack config key gemini
tapplack start "create a small CLI that validates JSON files"
```

</div>

<p class="tapplack-note">
New here? Read <a href="/start/install/">Install</a>, then <a href="/start/quickstart/">Quickstart</a>.
For the mental model behind agents, tools, and runs, read <a href="/start/concepts/">How it works</a>.
</p>
