#!/usr/bin/env node
/*
 * Copyright 2025-2026 SoTeen Studio
 *
 * Licensed under the Apache License, Version 2.0 (the "License")
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * Tapplack Agent entrypoint.
 *
 * Kept as `src/index.ts` for the existing `pnpm start` workflow; the actual
 * command implementation lives in `src/cli/main.ts`.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { printFatal, runCli } from './cli/main.js';

export { runCli };

/**
 * True when this file is the process entrypoint. Compares real paths instead of
 * checking the file name, so it works for `tsx src/index.ts` and for the bundled
 * `dist/index.js` (whatever extension the bundler emits).
 */
function isDirectRun(): boolean {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  runCli().catch((error: unknown) => {
    printFatal(error);
    process.exitCode = 1;
  });
}