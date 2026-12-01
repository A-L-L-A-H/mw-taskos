/**
 * Brain Integrity — database integrity and proof validation.
 */

import { openBrainStore, type BrainStorageDriver } from "../../brain/storage.js";
import { initializeBrainSchema } from "../../brain/schema.js";
import type { VerifierCheck } from "./types.js";
import { join } from "node:path";

export async function checkBrainIntegrity(
  repoRoot: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");

  try {
    const store = await openBrainStore({ dbPath });
    initializeBrainSchema(store);
    try {
      const integrity = store.get(
        "PRAGMA integrity_check;"
      ) as { integrity_check?: string } | undefined;
      checks.push({
        name: "brain:integrity",
        ok: integrity?.integrity_check === "ok",
        detail: integrity?.integrity_check ?? "unknown",
        severity: integrity?.integrity_check === "ok" ? "info" : "error",
      });

      const proofs = store.all(
        "SELECT envelope_sha256, merkle_root FROM proof_ledger;"
      ) as Array<{ envelope_sha256: string; merkle_root: string }>;
      const badProofs = proofs.filter(
        (p) =>
          typeof p.envelope_sha256 !== "string" || p.envelope_sha256.length !== 64
      );
      checks.push({
        name: "brain:proofs",
        ok: badProofs.length === 0,
        detail: `${proofs.length} proof(s), ${badProofs.length} invalid`,
        severity: badProofs.length === 0 ? "info" : "error",
      });
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({
      name: "brain:open",
      ok: false,
      detail: `${(e as Error).message} (${dbPath})`,
      severity: "error",
    });
  }

  return checks;
}