#!/usr/bin/env node
/**
 * verify-all.mjs — Single entrypoint for the full repository verification contract.
 *
 * Consolidates the verification steps previously duplicated across
 * .github/workflows/ci.yml, promote.yml, release.yml, and README/CONTRIBUTING docs:
 *
 *   1. bun run typecheck      (tsc --noEmit -p tsconfig.check.json)
 *   2. bun run lint           (eslint)
 *   3. bun run format:check   (scripts/build/build-guard.mjs)
 *   4. bun run build          (sync schemas/UI + tsc)
 *   5. bun run test           (typecheck + vitest)
 *   6. bun run verify:smoke   (scripts/verify/smoke-and-bench.mjs)
 *   7. bun run skill:sync     (scripts/build/sync-skills.mjs --check)
 *   8. node scripts/ci/check-pinned-actions.mjs
 *   9. node scripts/ci/check-release-state.mjs
 *  10. node scripts/ci/check-doc-contracts.mjs
 *  11. node scripts/ci/check-inv-004.mjs
 *
 * Exits 0 when every step passes; non-zero on first failure.
 * Safe to run locally and in CI on ubuntu-24.04 / windows-latest.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const root = process.cwd();

const STEPS = [
  { name: "typecheck", cmd: "bun", args: ["run", "typecheck"] },
  { name: "lint", cmd: "bun", args: ["run", "lint"] },
  { name: "format:check", cmd: "bun", args: ["run", "format:check"] },
  { name: "build", cmd: "bun", args: ["run", "build"] },
  { name: "test", cmd: "bun", args: ["run", "test"] },
  { name: "verify:smoke", cmd: "bun", args: ["run", "verify:smoke"] },
  { name: "skill:sync", cmd: "bun", args: ["run", "skill:sync"] },
  {
    name: "check-pinned-actions",
    cmd: "node",
    args: ["scripts/ci/check-pinned-actions.mjs"],
  },
  {
    name: "check-release-state",
    cmd: "node",
    args: ["scripts/ci/check-release-state.mjs"],
  },
  {
    name: "check-doc-contracts",
    cmd: "node",
    args: ["scripts/ci/check-doc-contracts.mjs"],
  },
  {
    name: "check-inv-004",
    cmd: "node",
    args: ["scripts/ci/check-inv-004.mjs"],
  },
];

function runStep(step) {
  try {
    execFileSync(step.cmd, step.args, {
      cwd: root,
      stdio: "inherit",
      encoding: "utf8",
    });
    console.log(`\n✅ ${step.name}: PASS`);
    return true;
  } catch (error) {
    console.error(
      `\n❌ ${step.name}: FAIL (exit code ${error.status ?? "unknown"})`,
    );
    return false;
  }
}

function main() {
  console.log("🔐 plan-taskos full verification contract\n");
  let allPassed = true;
  for (const step of STEPS) {
    if (!runStep(step)) {
      allPassed = false;
      break;
    }
  }
  if (allPassed) {
    console.log("\n🎉 All verification steps passed.");
    process.exit(0);
  }
  console.error(
    "\n💥 Verification contract failed. Fix the failing step before proceeding.",
  );
  process.exit(1);
}

main();
