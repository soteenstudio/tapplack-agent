#!/usr/bin/env node
/**
 * Tapplack Agent entrypoint.
 *
 * Kept as `src/index.ts` for the existing `pnpm start` workflow; the actual
 * command implementation lives in `src/cli/main.ts`.
 */

import { printFatal, runCli } from './cli/main.js';

export { runCli };

const entry = process.argv[1] ?? '';
const isDirectRun = entry.endsWith('index.ts') || entry.endsWith('index.js');

if (isDirectRun) {
  runCli().catch((error: unknown) => {
    printFatal(error);
    process.exitCode = 1;
  });
}
