// Copyright 2026 SoTeen Studio
// SPDX-License-Identifier: Apache-2.0

import { defineConfig } from 'tsdown';

/**
 * Production build: everything under src/ is bundled into ONE file,
 * `dist/index.js`, with no source maps.
 *
 * - Runtime dependencies (@anthropic-ai/sdk, openai, @google/genai, dotenv) stay
 *   external: tsdown leaves `dependencies` out of the bundle, so they are loaded
 *   from node_modules (always present in a linked checkout).
 * - Output is NOT minified: without a .map file, minified stack traces would be
 *   unreadable.
 * - tsdown does not type-check; `pnpm build` runs `tsc --noEmit` first.
 */
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: false,
  dts: true,
  minify: true,
  treeshake: true,
  // The package is "type": "module", so a plain .js extension is correct.
  fixedExtension: false,
});