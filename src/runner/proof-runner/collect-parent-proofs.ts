/**
 * Parent Proof Hash Collection — collects proof hashes from dependencies.
 */

import type { BrainStorageDriver } from "../../brain/storage.js";
import type { PlanTaskIR, LoadedPlanBundle } from "../../core/types.js";

export async function collectParentProofHashes(
  store: BrainStorageDriver,
  task: PlanTaskIR,
  bundle: LoadedPlanBundle,
  planId: string
): Promise<string[]> {
  const hashes: string[] = [];
  for (const depCode of task.graph.depends_on) {
    // Find the dependency task in the bundle
    const depTask = bundle.waves.flatMap((w) => w.tasks).find((t) => t.code === depCode);
    if (depTask) {
      // Check if dependency is done or skipped
      if (depTask.lifecycle.status === "done" || depTask.lifecycle.status === "skipped") {
        // Query proof_ledger by plan_id and task_code
        const proof = store.get(
          `SELECT envelope_sha256 FROM proof_ledger
           WHERE plan_id = ? AND task_code = ?
           ORDER BY recorded_at DESC LIMIT 1;`,
          planId,
          depCode
        ) as { envelope_sha256: string } | undefined;
        if (proof) {
          hashes.push(proof.envelope_sha256);
        }
      }
    }
  }
  return hashes.sort();
}