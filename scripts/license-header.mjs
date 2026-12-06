// Copyright 2026 SoTeen Studio
// SPDX-License-Identifier: Apache-2.0

/**
 * Install the project license header at the top of every TypeScript file in
 * `src/`. Existing license headers are removed first, so running this twice
 * produces the same result. Documentation comments are left alone.
 *
 *   pnpm license:headers
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'src';

const HEADER = [
  '/*',
  ' * Copyright 2025-2026 SoTeen Studio',
  ' *',
  ' * Licensed under the Apache License, Version 2.0 (the "License")',
  ' * you may not use this file except in compliance with the License.',
  ' * You may obtain a copy of the License at',
  ' *',
  ' * http://www.apache.org/licenses/LICENSE-2.0',
  ' */',
];

const LICENSE_MARKER = /Copyright|SPDX-License-Identifier|Licensed under the Apache License/i;

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) files.push(...walk(full));
    else if (full.endsWith('.ts')) files.push(full);
  }
  return files;
}

/**
 * Remove one leading license header, starting at `start`.
 * Returns the index where the remaining file begins, or null if there was no
 * recognizable license header at that position.
 */
function stripLeadingLicense(lines, start) {
  let i = start;
  if (i >= lines.length) return null;

  if (lines[i].startsWith('//')) {
    const block = [];
    while (i < lines.length && lines[i].startsWith('//')) {
      block.push(lines[i]);
      i++;
    }
    if (!LICENSE_MARKER.test(block.join('\n'))) return null;
  } else if (lines[i].startsWith('/*')) {
    const block = [];
    while (i < lines.length) {
      block.push(lines[i]);
      if (lines[i].includes('*/')) {
        i++;
        break;
      }
      i++;
    }
    if (!LICENSE_MARKER.test(block.join('\n'))) return null;
  } else {
    return null;
  }

  if (lines[i]?.trim() === '') i++;
  return i;
}

function applyHeader(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const before = raw.split(/\r?\n/);

  let start = 0;
  let shebang = [];
  if (before[0]?.startsWith('#!')) {
    shebang = [before[0]];
    start = 1;
  }

  let cursor = start;
  for (let pass = 0; pass < 4; pass++) {
    const next = stripLeadingLicense(before, cursor);
    if (next === null) break;
    cursor = next;
  }

  const rest = before.slice(cursor);
  const after = [...shebang, ...HEADER, '', ...rest];
  const output = after.join(eol);

  if (output === raw) return false;
  fs.writeFileSync(file, output);
  return true;
}

let updated = 0;
for (const file of walk(ROOT)) {
  if (applyHeader(file)) {
    updated++;
    console.log(`updated ${file}`);
  }
}
console.log(`\n${updated} file(s) updated`);
