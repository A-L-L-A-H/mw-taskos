/**
 * Composite Verifier — runs cross-repo verification suite.
 *
 * Combines:
 * - workspace drift (workspace.json, branches, remotes, ports, README, hygiene)
 * - plan schema validation + disjoint ownership + cycle detection
 * - lease freshness (stale/expired leases)
 * - protected-surface checks (D12 isolation, CI templates, gitleaks)
 * - binary/hygiene/lockfile/agent-config rules from AGENTS.md
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LoadedPlanBundle, PlanTaskIR, PlanValidationResult } from "../../core/types.js";
import { discoverPlans, loadPlanBundle } from "../../core/loader.js";
import { validatePlanBundle } from "../../core/validator.js";
import { proveDisjointOwnership } from "../../core/disjoint-prover.js";
import { buildWorkGraphDag } from "../../core/dag.js";
import { openBrainStore, type BrainStorageDriver } from "../../brain/storage.js";
import { initializeBrainSchema } from "../../brain/schema.js";

import type {
  VerifierResult,
  VerifierCheck,
  VerifierOptions,
} from "./types.js";

import { checkDrift } from "./drift.js";
import { checkPlans } from "./plans.js";
import { checkLeases } from "./leases.js";
import { checkProtectedSurfaces } from "./protected.js";
import { checkBrainIntegrity } from "./brain.js";

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

export async function runCompositeVerifier(
  options: VerifierOptions
): Promise<VerifierResult> {
  const { repoRoot, planId, strict = false, json = false } = options;

  // Load workspace manifest
  const manifestPath = join(repoRoot, "workspace.json");
  const manifest = readJson<any>(manifestPath);
  if (!manifest) {
    return {
      ok: false,
      checks: [
        {
          name: "workspace:manifest",
          ok: false,
          detail: "workspace.json not found or invalid",
          severity: "error",
        },
      ],
      summary: { passed: 0, failed: 1, warnings: 0 },
    };
  }

  const allChecks: VerifierCheck[] = [];

  // 1. Drift / workspace consistency
  allChecks.push(...(await checkDrift(repoRoot, manifest, strict)));

  // 2. Plan validation
  allChecks.push(...(await checkPlans(repoRoot, planId)));

  // 3. Lease freshness
  allChecks.push(...(await checkLeases(repoRoot)));

  // 4. Protected surfaces
  allChecks.push(...(await checkProtectedSurfaces(repoRoot)));

  // 5. Brain integrity
  allChecks.push(...(await checkBrainIntegrity(repoRoot)));

  // Summary
  const passed = allChecks.filter((c) => c.ok).length;
  const failed = allChecks.filter(
    (c) => !c.ok && c.severity === "error"
  ).length;
  const warnings = allChecks.filter(
    (c) => !c.ok && c.severity === "warning"
  ).length;

  return {
    ok: failed === 0,
    checks: allChecks,
    summary: { passed, failed, warnings },
  };
}

export function formatVerifierOutput(
  result: VerifierResult,
  json: boolean
): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }
  const lines: string[] = [];
  for (const check of result.checks) {
    const icon = check.ok ? "PASS" : check.severity === "error" ? "FAIL" : "WARN";
    const repoPrefix = check.repo ? `[${check.repo}] ` : "";
    lines.push(`${icon} ${repoPrefix}${check.name} — ${check.detail}`);
  }
  lines.push("");
  lines.push(
    `Summary: ${result.summary.passed} passed, ${result.summary.failed} failed, ${result.summary.warnings} warnings`
  );
  return lines.join("\n");
}

// Re-export all public types and functions
export type {
  VerifierResult,
  VerifierCheck,
  VerifierOptions,
} from "./types.js";