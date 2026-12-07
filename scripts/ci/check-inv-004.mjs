#!/usr/bin/env node
// check-inv-004.mjs — Enforce the INV-004 architecture boundary.
//
// INV-004 states that `mw-taskos` adapters must NOT import the MoonWitness ORM
// packages. TaskOS ships as a standalone `bun build --compile` binary and its
// HTTP adapter talks to the ORM over the wire (WorkGraph v2 contract), so an
// ORM import inside `src/adapters/**` would:
//   1. break the standalone binary build, and
//   2. silently create a second source of truth for WorkGraph state.
//
// The rule is currently only stated in code comments, so nothing fails when it
// is violated. This gate turns it into a hard, machine-checked boundary.
//
// Exits 0 when no adapter imports an ORM package; exits 1 otherwise.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const ADAPTERS_DIR = join(ROOT, "src", "adapters");

// Any ORM-family package is forbidden: the bare core `@moonwitness/orm` plus
// every `@moonwitness/orm-*` addon. A prefix rule cannot drift as new ORM
// packages are added (the previous hardcoded list named only 7 of 13).
function isForbiddenOrmSpecifier(specifier) {
  return (
    specifier === "@moonwitness/orm" ||
    specifier.startsWith("@moonwitness/orm-") ||
    specifier === "@moonwitness/orm/" ||
    specifier.startsWith("@moonwitness/orm/")
  );
}

function collectTypeScriptFiles(dir) {
  const results = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTypeScriptFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function main() {
  const files = collectTypeScriptFiles(ADAPTERS_DIR);
  if (files.length === 0) {
    console.error("❌ No TypeScript files found under src/adapters");
    process.exit(1);
  }

  const violations = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const lines = source.split("\n");
    lines.forEach((line, index) => {
      const importMatch = line.match(
        /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/,
      );
      if (!importMatch) return;
      const specifier = importMatch[1];
      if (!isForbiddenOrmSpecifier(specifier)) return;
      violations.push({
        file: file.slice(ROOT.length + 1).replace(/\\/g, "/"),
        line: index + 1,
        specifier,
        text: line.trim(),
      });
    });
  }

  if (violations.length > 0) {
    console.error("❌ INV-004 violation: ORM import inside src/adapters/**\n");
    for (const v of violations) {
      console.error(`   ${v.file}:${v.line} → ${v.specifier}`);
      console.error(`     ${v.text}`);
    }
    console.error(
      "\n💡 TaskOS must talk to the ORM over HTTP (WorkGraph v2 contract), not import it.",
    );
    console.error(
      "   See src/adapters/orm-http.adapter.ts for the intended zero-import pattern.",
    );
    process.exit(1);
  }

  console.log(
    `✅ INV-004 boundary held: 0 ORM imports across ${files.length} adapter file(s)`,
  );
}

main();
