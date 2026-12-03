/**
 * Parent Proof Hash Collection — collects proof hashes from dependencies.
 */

import type { BrainStorageDriver } from "../../brain/storage.js";
import type { PlanTaskIR, LoadedPlanBundle } from "../../core/types.js";
import { skippedDependencyProofHash } from "../../brain/merkle-dag.js";

export interface ParentProofCheckResult {
  readonly satisfied: boolean;
  readonly missingDeps: readonly string[];
  readonly hashes: readonly string[];
  readonly skippedDependencies?: Readonly<Record<string, "skipped" | "cancelled">>;
}

export async function collectParentProofStatus(
  store: BrainStorageDriver,
  task: PlanTaskIR,
  bundle: LoadedPlanBundle,
  planId: string
): Promise<ParentProofCheckResult> {
  const hashes: string[] = [];
  const missingDeps: string[] = [];
  const skippedDependencies: Record<string, "skipped" | "cancelled"> = {};
  const allTasks = bundle.waves.flatMap((w) => w.tasks);

  for (const depCode of task.graph.depends_on) {
    const depTask = allTasks.find((t) => t.code === depCode);
    const status = depTask?.lifecycle.status;
    if (!depTask || (status !== "done" && status !== "skipped" && status !== "cancelled")) {
      missingDeps.push(depCode);
      continue;
    }
    if (status === "done") {
      const proof = store.get(
        `SELECT envelope_sha256 FROM proof_ledger
         WHERE plan_id = ? AND task_code = ?
         ORDER BY recorded_at DESC LIMIT 1;`,
        planId,
        depCode
      ) as { envelope_sha256: string } | undefined;
      if (proof) {
        hashes.push(proof.envelope_sha256);
      } else {
        missingDeps.push(depCode);
      }
    } else if (status === "skipped" || status === "cancelled") {
      // Emit sentinel hash for skipped/cancelled dependencies
      hashes.push(skippedDependencyProofHash(depCode, status));
      skippedDependencies[depCode] = status;
    }
  }

  return {
    satisfied: missingDeps.length === 0,
    missingDeps,
    hashes: hashes.sort(),
    skippedDependencies,
  };
}

export async function collectParentProofHashes(
  store: BrainStorageDriver,
  task: PlanTaskIR,
  bundle: LoadedPlanBundle,
  planId: string
): Promise<string[]> {
  const res = await collectParentProofStatus(store, task, bundle, planId);
  return [...res.hashes];
}