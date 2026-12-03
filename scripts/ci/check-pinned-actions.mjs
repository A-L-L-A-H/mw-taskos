#!/usr/bin/env node
// check-pinned-actions.mjs — Fail when workflow actions are not pinned to immutable commit SHAs.
// Exits 0 when every remote action uses a 40-hex commit SHA; 1 otherwise.

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const WORKFLOWS_DIR = '.github/workflows';
const USES_RE = /^\s*(?:-\s*)?uses:\s*(\S+)\s*(?:#.*)?$/;
const LOCAL_RE = /^(\.\.?\/|docker:\/\/)/;
const SHA_RE = /^[0-9a-f]{40}$/;

function listWorkflowFiles() {
  return readdirSync(WORKFLOWS_DIR)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => join(WORKFLOWS_DIR, name));
}

function main() {
  const failures = [];
  let checked = 0;

  for (const file of listWorkflowFiles()) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      const match = line.match(USES_RE);
      if (!match) return;
      const uses = match[1];
      if (LOCAL_RE.test(uses)) return;
      checked += 1;
      const ref = uses.slice(uses.indexOf('@') + 1);
      if (!uses.includes('@') || !SHA_RE.test(ref)) {
        failures.push(`${file}:${index + 1}: ${uses} is not pinned to a 40-char commit SHA`);
      }
    });
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    console.error(`\n${failures.length} unpinned action reference(s) found (${checked} checked).`);
    process.exit(1);
  }

  console.log(`PASS all ${checked} remote action references are SHA-pinned.`);
  process.exit(0);
}

main();
