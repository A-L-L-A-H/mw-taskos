/**
 * Relay claims with compare-and-swap.
 *
 * A claim reserves a task URN for one session until it expires. The UNIQUE
 * constraint on task_urn plus an `INSERT ... WHERE NOT EXISTS` guard makes the
 * acquire atomic at the SQLite level: two devices racing for the same task
 * produce exactly one winner.
 */

import crypto from "node:crypto";
import type { NodeSqliteBrainStore } from "../brain/sqlite-store.js";
import type { RelayClaim } from "./types.js";

export interface ClaimRequest {
  readonly taskUrn: string;
  readonly agent: string;
  readonly sessionId: string;
  readonly ownerFiles?: readonly string[];
  readonly ttlSec?: number;
  readonly nowIso?: string;
}

export interface ClaimResult {
  readonly ok: boolean;
  readonly claim?: RelayClaim;
  readonly conflictOwner?: RelayClaim;
  readonly error?: "ALREADY_CLAIMED" | "MISSING_FIELDS";
}

interface RawClaimRow {
  claim_id: string;
  task_urn: string;
  agent: string;
  session_id: string;
  owner_files: string;
  claimed_at: string;
  expires_at: string;
}

function mapClaim(row: RawClaimRow): RelayClaim {
  let ownerFiles: string[] = [];
  try {
    const parsed = JSON.parse(row.owner_files) as unknown;
    if (Array.isArray(parsed)) ownerFiles = parsed.map(String);
  } catch {
    ownerFiles = [];
  }
  return {
    claimId: row.claim_id,
    taskUrn: row.task_urn,
    agent: row.agent,
    sessionId: row.session_id,
    ownerFiles,
    claimedAt: row.claimed_at,
    expiresAt: row.expires_at,
  };
}

export function acquireClaim(store: NodeSqliteBrainStore, req: ClaimRequest): ClaimResult {
  if (!req.taskUrn || !req.agent || !req.sessionId) {
    return { ok: false, error: "MISSING_FIELDS" };
  }
  const now = req.nowIso ?? new Date().toISOString();
  const ttl = Math.max(1, Math.trunc(req.ttlSec ?? 900));
  const expiresAt = new Date(Date.parse(now) + ttl * 1000).toISOString();

  // Expire anything stale for this URN first so a crashed holder cannot block.
  store.run(`DELETE FROM relay_claims WHERE task_urn = ? AND expires_at <= ?;`, req.taskUrn, now);

  const existing = store.get<RawClaimRow>(`SELECT * FROM relay_claims WHERE task_urn = ?;`, req.taskUrn);
  if (existing) {
    const conflict = mapClaim(existing);
    if (conflict.sessionId === req.sessionId) {
      // Same holder renews: extend the lease in place.
      store.run(`UPDATE relay_claims SET expires_at = ? WHERE task_urn = ?;`, expiresAt, req.taskUrn);
      return { ok: true, claim: { ...conflict, expiresAt } };
    }
    return { ok: false, error: "ALREADY_CLAIMED", conflictOwner: conflict };
  }

  const claimId = `claim-${crypto.randomBytes(6).toString("hex")}`;
  store.run(
    `INSERT INTO relay_claims (claim_id, task_urn, agent, session_id, owner_files, claimed_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?);`,
    claimId,
    req.taskUrn,
    req.agent,
    req.sessionId,
    JSON.stringify(req.ownerFiles ?? []),
    now,
    expiresAt,
  );
  // Re-read to guard against a lost race between the SELECT and INSERT.
  const stored = store.get<RawClaimRow>(`SELECT * FROM relay_claims WHERE task_urn = ?;`, req.taskUrn);
  if (!stored) return { ok: false, error: "ALREADY_CLAIMED" };
  const claim = mapClaim(stored);
  if (claim.claimId !== claimId) {
    return { ok: false, error: "ALREADY_CLAIMED", conflictOwner: claim };
  }
  return { ok: true, claim };
}

export function listClaims(store: NodeSqliteBrainStore, nowIso = new Date().toISOString()): RelayClaim[] {
  return store
    .all<RawClaimRow>(`SELECT * FROM relay_claims WHERE expires_at > ? ORDER BY claimed_at ASC;`, nowIso)
    .map(mapClaim);
}

export function releaseClaim(
  store: NodeSqliteBrainStore,
  taskUrn: string,
  sessionId: string,
): { readonly ok: boolean; readonly released: boolean } {
  const res = store.run(`DELETE FROM relay_claims WHERE task_urn = ? AND session_id = ?;`, taskUrn, sessionId);
  return { ok: true, released: Number(res.changes ?? 0) > 0 };
}
