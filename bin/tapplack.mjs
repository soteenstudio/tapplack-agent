#!/usr/bin/env node
// Copyright 2026 SoTeen Studio
// SPDX-License-Identifier: Apache-2.0

/**
 * `tapplack` launcher.
 *
 * Prefers the bundled CLI (dist/index.js). In a linked development checkout it falls back to
 * running the TypeScript entrypoint through the locally installed tsx loader.
 */

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// tsdown emits a single bundle: dist/index.js (or index.mjs on some versions).
const distEntry = ['index.js', 'index.mjs'].map((name) => join(root, 'dist', name)).find((file) => existsSync(file));
const srcEntry = join(root, 'src', 'index.ts');
const tsxLoader = join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const passthrough = process.argv.slice(2);

let result;

if (distEntry) {
  result = spawnSync(process.execPath, [distEntry, ...passthrough], {
    stdio: 'inherit',
    env: process.env,
  });
} else if (existsSync(srcEntry) && existsSync(tsxLoader)) {
  result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(tsxLoader).href, srcEntry, ...passthrough],
    { stdio: 'inherit', env: process.env },
  );
} else {
  process.stderr.write(
    `tapplack: cannot find a runnable entrypoint in ${root}\n` +
      'Run `pnpm install && pnpm build` (or `pnpm setup`) first.\n',
  );
  process.exit(1);
}

if (result.error) {
  process.stderr.write(`tapplack: failed to start: ${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 1);