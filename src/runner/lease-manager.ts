/**
 * T20 — Atomic Multi-Agent TTL Lease Manager.
 *
 * Uses SQLite `BEGIN IMMEDIATE` transactions for lock-free concurrent lease claims.
 * Reaps expired leases, mirrors active leases to `.plan/<plan-id>/.leases.local.json`.
 */

import { randomUUID } from "node:crypto";
import type { BrainStorageDriver } from "../brain/storage.js";
import { basename, dirname, join } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";

export interface LeaseClaimInput {
  readonly taskUrn: string;
  readonly agentRuntime: string;
  readonly sessionId: string;
  readonly modelTier?: string;
  readonly ttlSec?: number;
  readonly nowIso?: string;
  readonly repoRoot?: string;
  readonly baselineDirtyFiles?: readonly string[];
}

export interface LeaseClaimResult {
  readonly ok: boolean;
  readonly lease?: LeaseRecord;
  readonly error?: "LEASE_CONFLICT" | "TASK_NOT_FOUND";
  readonly existingLease?: LeaseRecord;
}

export interface LeaseRecord {
  readonly task_urn: string;
  readonly agent_runtime: string;
  readonly session_id: string;
  readonly model_tier: string;
  readonly acquired_at: string;
  readonly expires_at: string;
  readonly renewed_at: string;
  readonly baseline_dirty_json?: string;
}

export interface LeaseRenewResult {
  readonly ok: boolean;
  readonly lease?: LeaseRecord;
  readonly error?: "LEASE_NOT_FOUND" | "SESSION_MISMATCH";
}

export interface LeaseReleaseResult {
  readonly ok: boolean;
  readonly error?: "LEASE_NOT_FOUND" | "SESSION_MISMATCH";
}

export interface ActiveLease {
  readonly taskUrn: string;
  readonly agentRuntime: string;
  readonly sessionId: string;
  readonly modelTier: string;
  readonly acquiredAt: string;
  readonly expiresAt: string;
  readonly renewedAt: string;
}

/**
 * Claim a task lease atomically using BEGIN IMMEDIATE transaction.
 * Reaps expired leases first. Returns LEASE_CONFLICT if another session holds an active lease.
 */
export async function claimTaskLease(
  store: BrainStorageDriver,
  input: LeaseClaimInput
): Promise<LeaseClaimResult> {
  const ttlSec = input.ttlSec ?? 900;
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nowSec = Math.floor(new Date(nowIso).getTime() / 1000);
  const expiresSec = nowSec + ttlSec;
  const expiresIso = new Date(expiresSec * 1000).toISOString();

  const baselineJson =
    input.baselineDirtyFiles !== undefined ? JSON.stringify([...input.baselineDirtyFiles]) : "";

  const result = store.transactionImmediate((tx) => {
    // Reap expired leases first
    tx.run(`DELETE FROM leases WHERE expires_at <= ?;`, nowIso);

    // Check for existing active lease (unreleased)
    const existing = tx.get(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
       FROM leases WHERE task_urn = ? AND expires_at > ? AND released = 0;`,
      input.taskUrn,
      nowIso
    ) as LeaseRecord | undefined;

    if (existing) {
      if (existing.session_id === input.sessionId) {
        const nextBaseline =
          input.baselineDirtyFiles !== undefined
            ? baselineJson
            : (existing.baseline_dirty_json ?? "");
        // Same session - renew instead
        const updSql =
          "UPDATE leases SET expires_at = ?, renewed_at = ?, model_tier = ?, " +
          "baseline_dirty_json = ? WHERE task_urn = ? AND session_id = ? AND released = 0;";
        tx.run(
          updSql,
          expiresIso,
          nowIso,
          input.modelTier ?? existing.model_tier,
          nextBaseline,
          input.taskUrn,
          input.sessionId
        );
        return {
          ok: true,
          lease: {
            ...existing,
            expires_at: expiresIso,
            renewed_at: nowIso,
            model_tier: input.modelTier ?? existing.model_tier,
            baseline_dirty_json: nextBaseline,
          },
        };
      }
      // Different session holds lease
      return { ok: false, error: "LEASE_CONFLICT" as const, existingLease: existing };
    }

    // Insert new lease
    const leaseId = randomUUID();
    const insSql =
      "INSERT INTO leases (lease_id, task_urn, agent_runtime, session_id, model_tier, " +
      "acquired_at, expires_at, renewed_at, released, baseline_dirty_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?);";
    tx.run(
      insSql,
      leaseId,
      input.taskUrn,
      input.agentRuntime,
      input.sessionId,
      input.modelTier ?? "fast",
      nowIso,
      expiresIso,
      nowIso,
      baselineJson
    );

    return {
      ok: true,
      lease: {
        task_urn: input.taskUrn,
        agent_runtime: input.agentRuntime,
        session_id: input.sessionId,
        model_tier: input.modelTier ?? "fast",
        acquired_at: nowIso,
        expires_at: expiresIso,
        renewed_at: nowIso,
        baseline_dirty_json: baselineJson,
      },
    };
  });

  if (result.ok && result.lease) {
    await mirrorLeasesLocal(store, extractPlanIdFromUrn(input.taskUrn), input.repoRoot);
  }

  return result;
}

export function getActiveLease(
  store: BrainStorageDriver,
  taskUrn: string,
  sessionId?: string
): LeaseRecord | undefined {
  const nowIso = new Date().toISOString();
  if (sessionId) {
    return store.get(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
       FROM leases WHERE task_urn = ? AND session_id = ? AND expires_at > ? AND released = 0 LIMIT 1;`,
      taskUrn,
      sessionId,
      nowIso
    ) as LeaseRecord | undefined;
  }
  return store.get(
    `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
     FROM leases WHERE task_urn = ? AND expires_at > ? AND released = 0 ORDER BY acquired_at DESC LIMIT 1;`,
    taskUrn,
    nowIso
  ) as LeaseRecord | undefined;
}

/**
 * Renew an existing lease for the same session.
 */
export async function renewTaskLease(
  store: BrainStorageDriver,
  taskUrn: string,
  sessionId: string,
  ttlSec = 900,
  nowIso?: string,
  repoRoot?: string
): Promise<LeaseRenewResult> {
  const now = nowIso ?? new Date().toISOString();
  const nowSec = Math.floor(new Date(now).getTime() / 1000);
  const expiresSec = nowSec + ttlSec;
  const expiresIso = new Date(expiresSec * 1000).toISOString();

  const result = store.transactionImmediate((tx) => {
    const existing = tx.get(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
       FROM leases WHERE task_urn = ? AND session_id = ? AND expires_at > ? AND released = 0;`,
      taskUrn,
      sessionId,
      now
    ) as LeaseRecord | undefined;

    if (!existing) {
      return { ok: false, error: "LEASE_NOT_FOUND" as const };
    }

    tx.run(
      `UPDATE leases SET expires_at = ?, renewed_at = ? WHERE task_urn = ? AND session_id = ?;`,
      expiresIso,
      now,
      taskUrn,
      sessionId
    );

    return {
      ok: true,
      lease: { ...existing, expires_at: expiresIso, renewed_at: now },
    };
  });

  if (result.ok && result.lease) {
    await mirrorLeasesLocal(store, extractPlanIdFromUrn(taskUrn), repoRoot);
  }

  return result;
}

/**
 * Release a lease held by the given session.
 */
export async function releaseTaskLease(
  store: BrainStorageDriver,
  taskUrn: string,
  sessionId: string,
  repoRoot?: string
): Promise<LeaseReleaseResult> {
  const result = store.transactionImmediate((tx) => {
    const existing = tx.get(
      `SELECT 1 FROM leases WHERE task_urn = ? AND session_id = ? AND released = 0;`,
      taskUrn,
      sessionId
    );

    if (!existing) {
      return { ok: false, error: "LEASE_NOT_FOUND" as const };
    }

    tx.run(
      `UPDATE leases SET released = 1 WHERE task_urn = ? AND session_id = ?;`,
      taskUrn,
      sessionId
    );

    return { ok: true };
  });

  if (result.ok) {
    await mirrorLeasesLocal(store, extractPlanIdFromUrn(taskUrn), repoRoot);
  }

  return result;
}

/**
 * List all active (unexpired, unreleased) leases.
 */
export async function listActiveLeases(
  store: BrainStorageDriver,
  nowIso: string = new Date().toISOString()
): Promise<ActiveLease[]> {
  const rows = store.all(
    `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at
     FROM leases WHERE expires_at > ? AND released = 0 ORDER BY acquired_at;`,
    nowIso
  ) as LeaseRecord[];

  return rows.map((r) => ({
    taskUrn: r.task_urn,
    agentRuntime: r.agent_runtime,
    sessionId: r.session_id,
    modelTier: r.model_tier,
    acquiredAt: r.acquired_at,
    expiresAt: r.expires_at,
    renewedAt: r.renewed_at,
  }));
}

/**
 * Reap expired leases deterministically.
 */
export async function reapExpiredLeases(store: BrainStorageDriver, nowIso?: string): Promise<number> {
  const now = nowIso ?? new Date().toISOString();
  let count = 0;

  store.transactionImmediate((tx) => {
    const result = tx.run(`DELETE FROM leases WHERE expires_at <= ?;`, now);
    count = (result as { changes: number }).changes ?? 0;
  });

  return count;
}

function extractPlanIdFromUrn(taskUrn: string): string {
  const parts = taskUrn.split(":");
  if (parts.length >= 6) return parts[4]?.split("/")[0] || "default";
  if (parts.length === 5) return parts[3]?.split("/")[0] || "default";
  return "default";
}

/**
 * Mirror active leases to gitignored .leases.local.json inside explicit repoRoot (never polluting tool cwd).
 */
async function mirrorLeasesLocal(store: BrainStorageDriver, planId: string, repoRoot?: string): Promise<void> {
  try {
    if (!store.dbPath || store.dbPath === ":memory:") return;
    const brainDir = dirname(store.dbPath);
    const storePlanDir = dirname(brainDir);
    const rootPlanDir = repoRoot
      ? join(repoRoot, ".plan")
      : basename(brainDir) === ".brain" && basename(storePlanDir) === ".plan"
        ? storePlanDir
        : null;
    if (!rootPlanDir) return;

    const nowIso = new Date().toISOString();
    const rows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at
       FROM leases WHERE expires_at > ? AND released = 0 AND task_urn LIKE ?;`,
      nowIso,
      `%:${planId}:%`
    ) as LeaseRecord[];

    const leasesLocal = rows.map((r) => ({
      taskUrn: r.task_urn,
      agentRuntime: r.agent_runtime,
      sessionId: r.session_id,
      modelTier: r.model_tier,
      acquiredAt: r.acquired_at,
      expiresAt: r.expires_at,
      renewedAt: r.renewed_at,
    }));

    const localPath = join(rootPlanDir, planId, ".leases.local.json");
    await mkdir(join(localPath, ".."), { recursive: true });
    await writeFile(localPath, JSON.stringify({ leases: leasesLocal, updatedAt: nowIso }, null, 2), "utf8");
  } catch {
    // Non-fatal: mirroring is best-effort
  }
}

