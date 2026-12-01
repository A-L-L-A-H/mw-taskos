/**
 * Plan Validation — schema validation, disjoint ownership, cycle detection.
 */

import type { LoadedPlanBundle, PlanValidationResult } from "../../core/types.js";
import { validatePlanBundle } from "../../core/validator.js";
import { proveDisjointOwnership } from "../../core/disjoint-prover.js";
import { buildWorkGraphDag } from "../../core/dag.js";
import type { VerifierCheck } from "./types.js";
import { discoverPlans, loadPlanBundle } from "../../core/loader.js";

export async function checkPlans(
  repoRoot: string,
  planId?: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const bundles = planId
    ? [await loadPlanBundle(repoRoot, planId)].filter(Boolean)
    : await discoverPlans(repoRoot);

  for (const bundle of bundles) {
    if (!bundle) continue;
    checks.push(...await schemaChecks(bundle));
    checks.push(...ownershipChecks(bundle));
    checks.push(...cycleChecks(bundle));
  }

  return checks;
}

async function schemaChecks(bundle: LoadedPlanBundle): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const planId = bundle.manifest.plan_id;
  const validation: PlanValidationResult = await validatePlanBundle(bundle);

  for (const err of validation.errors) {
    checks.push({
      name: `plan:${planId}:schema`,
      ok: false,
      detail:
        `${err.code}: ${err.message}` +
        `${err.taskCode ? ` (task ${err.taskCode})` : ""}` +
        `${err.path ? ` @ ${err.path}` : ""}`,
      severity: "error",
    });
  }
  for (const warn of validation.warnings) {
    checks.push({
      name: `plan:${planId}:schema:warn`,
      ok: true,
      detail: `${warn.code}: ${warn.message}${warn.taskCode ? ` (task ${warn.taskCode})` : ""}`,
      severity: "warning",
    });
  }
  checks.push({
    name: `plan:${planId}:schema`,
    ok: validation.errors.length === 0,
    detail: validation.errors.length === 0 ? "valid" : `${validation.errors.length} error(s)`,
    severity: validation.errors.length === 0 ? "info" : "error",
  });
  return checks;
}

function ownershipChecks(bundle: LoadedPlanBundle): VerifierCheck[] {
  const checks: VerifierCheck[] = [];
  const planId = bundle.manifest.plan_id;
  const proof = proveDisjointOwnership(bundle.waves.flatMap((w) => w.tasks));

  checks.push({
    name: `plan:${planId}:ownership`,
    ok: proof.conflicts.length === 0,
    detail: proof.conflicts.length === 0 ? "disjoint" : `${proof.conflicts.length} conflict(s)`,
    severity: proof.conflicts.length === 0 ? "info" : "error",
  });
  for (const c of proof.conflicts) {
    checks.push({
      name: `plan:${planId}:ownership:conflict`,
      ok: false,
      detail: `tasks ${c.taskA} & ${c.taskB} share ${c.patternA} / ${c.patternB}`,
      severity: "error",
    });
  }
  return checks;
}

function cycleChecks(bundle: LoadedPlanBundle): VerifierCheck[] {
  const planId = bundle.manifest.plan_id;
  const dag = buildWorkGraphDag(bundle.waves.flatMap((w) => w.tasks));
  return [
    {
      name: `plan:${planId}:cycles`,
      ok: dag.cycles.length === 0,
      detail:
        dag.cycles.length === 0
          ? "acyclic"
          : `${dag.cycles.length} cycle(s): ${dag.cycles.map((c) => c.join(" -> ")).join("; ")}`,
      severity: dag.cycles.length === 0 ? "info" : "error",
    },
  ];
}