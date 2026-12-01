#!/usr/bin/env node
/**
 * Scoped TypeScript gate.
 *
 * Runs the project typecheck once and fails only when the reported errors belong
 * to the files this task owns. This keeps per-task gates honest while other
 * files in the same working tree are still being repaired.
 *
 * Usage:
 *   node scripts/ci/tsc-own-scope.mjs <path> [<path> ...]
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const projectRoot = resolve(process.cwd());
const tscPath = join(projectRoot, "node_modules", "typescript", "bin", "tsc");
const tsconfigPath = join(projectRoot, "ui", "tsconfig.json");

const owned = process.argv
  .slice(2)
  .filter((value) => value.length > 0)
  .map((value) => value.replace(/\\/g, "/").replace(/^\.\//, ""));

if (owned.length === 0) {
  console.error("tsc-own-scope: pass at least one owned path");
  process.exit(2);
}

if (!existsSync(tsconfigPath)) {
  console.error(`tsc-own-scope: missing ${tsconfigPath}`);
  process.exit(2);
}

const run = spawnSync(
  process.execPath,
  [tscPath, "-p", "ui/tsconfig.json", "--noEmit", "--pretty", "false"],
  { cwd: projectRoot, encoding: "utf8" }
);

const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
const lines = output.split(/\r?\n/).filter((line) => line.trim().length > 0);
const errorLines = lines.filter((line) => /\(\d+,\d+\): error TS\d+/.test(line));

const scoped = errorLines.filter((line) => {
  const match = /^(.+?)\(\d+,\d+\): error TS\d+/.exec(line);
  if (!match) return false;
  const file = match[1].replace(/\\/g, "/").replace(/^\.\//, "");
  return owned.some((candidate) => file === candidate || file.endsWith(`/${candidate}`));
});

if (scoped.length > 0) {
  console.error(`tsc-own-scope: ${scoped.length} error(s) in owned files`);
  for (const line of scoped) console.error(`  ${line}`);
  process.exit(1);
}

console.log(
  `tsc-own-scope: PASS (${owned.length} owned file(s), ${errorLines.length} error(s) elsewhere)`
);
process.exit(0);
