/**
 * Lease Freshness — checks for stale/expired leases in the brain database.
 */

import { join } from "node:path";
import { openBrainStore, type BrainStorageDriver } from "../../brain/storage.js";
import { initializeBrainSchema } from "../../brain/schema.js";
import type { VerifierCheck } from "./types.js";

function leaseCheck(lease: {
  task_urn: string;
  agent_runtime: string;
  session_id: string;
  expires_at: string;
}): VerifierCheck {
  const remaining = new Date(lease.expires_at).getTime() - Date.now();
  const fresh = remaining > 0;
  return {
    name: `lease:${lease.task_urn}`,
    ok: fresh,
    detail: `agent=${lease.agent_runtime} session=${lease.session_id} ` +
      (fresh ? `expires in ${Math.round(remaining / 60000)}m` : "EXPIRED"),
    severity: fresh ? "info" : "error",
  };
}

function checkStoreLeases(store: BrainStorageDriver, checks: VerifierCheck[]): void {
  const staleLeases = store.all(
    "SELECT COUNT(*) AS c FROM leases WHERE released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');"
  ) as Array<{ c: number }>;
  const count = staleLeases[0]?.c ?? 0;
  checks.push({
    name: "brain:stale-leases",
    ok: count === 0,
    detail: `${count} stale/expired lease(s)`,
    severity: count === 0 ? "info" : "error",
  });

  const activeLeases = store.all(
    "SELECT task_urn, agent_runtime, session_id, expires_at FROM leases WHERE released = 0;"
  ) as Array<{
    task_urn: string;
    agent_runtime: string;
    session_id: string;
    expires_at: string;
  }>;

  for (const lease of activeLeases) checks.push(leaseCheck(lease));

  if (activeLeases.length === 0) {
    checks.push({
      name: "brain:leases",
      ok: true,
      detail: "no active leases",
      severity: "info",
    });
  }
}

export async function checkLeases(repoRoot: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");

  try {
    const store = await openBrainStore({ dbPath });
    initializeBrainSchema(store);
    try {
      checkStoreLeases(store, checks);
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
