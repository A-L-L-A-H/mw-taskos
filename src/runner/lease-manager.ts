/**
 * T20 — Atomic Multi-Agent TTL Lease Manager.
 *
 * Uses SQLite `BEGIN IMMEDIATE` transactions for lock-free concurrent lease claims.
 * Reaps expired leases, mirrors active leases to `.plan/<plan-id>/.leases.local.json`.
 */

import { randomUUID } from "node:crypto";
import type { BrainStorageDriver, TransactionHandle } from "../brain/storage.js";
import { episodeFilePath, episodeKey, parseOwnerFiles } from "../brain/em-types.js";
import { redactSensitiveText, sha256Hex } from "../core/redaction.js";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { appendFile, mkdir, writeFile } from "node:fs/promises";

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
  readonly ttlRemainingMs?: number;
  readonly ageMs?: number;
  readonly dbNow?: string;
}

export interface StaleLeaseRecord extends ActiveLease {
  readonly released: number;
  readonly reapedAt: string;
  readonly reapReason: string;
}

/**
 * Normalize an optional timestamp to canonical UTC ISO-8601 with milliseconds (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 */
export function canonicalUtcIso(raw?: string): string {
  if (raw !== undefined) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

/**
 * Resolve current DB clock timestamp in canonical UTC ISO-8601 with milliseconds,
 * or normalize an explicit timestamp override.
 */
function resolveClockIso(store: Pick<BrainStorageDriver, "mode" | "get">, explicitNowIso?: string): string {
  if (explicitNowIso !== undefined) {
    return canonicalUtcIso(explicitNowIso);
  }
  if (store.mode !== "memory") {
    try {
      const row = store.get("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS now_iso;") as
        | { now_iso?: string }
        | undefined;
      if (row?.now_iso) return row.now_iso;
    } catch {
      // Fall back to process clock if driver cannot evaluate strftime.
    }
  }
  return new Date().toISOString();
}

/**
 * Idempotently ensure soft-reap columns (`reaped_at`, `reap_reason`) exist on `leases`.
 */
export function ensureLeaseSoftReapColumns(store: Pick<BrainStorageDriver, "exec">): void {
  for (const sql of [
    "ALTER TABLE leases ADD COLUMN reaped_at TEXT NOT NULL DEFAULT '';",
    "ALTER TABLE leases ADD COLUMN reap_reason TEXT NOT NULL DEFAULT '';",
  ]) {
    try {
      store.exec(sql);
    } catch {
      // Column already exists or storage driver does not support ALTER TABLE.
    }
  }
}

interface ExpiringLeaseRow extends LeaseRecord {
  readonly lease_id?: string | null;
}

interface RecordedLeaseFailureEpisode {
  readonly episode_id: string;
  readonly kind: "failure";
  readonly summary: string;
  readonly failure_pattern: string;
  readonly owner_files: readonly string[];
  readonly task_urn: string;
  readonly plan_id: string;
  readonly importance_bps: number;
  readonly status: "active";
  readonly reversible: boolean;
  readonly provenance_sha256: string;
  readonly recorded_at: string;
}

function resolveOwnerFilesForTask(
  tx: TransactionHandle,
  row: ExpiringLeaseRow
): { ownerFiles: string[]; planId: string } {
  let ownerFiles: string[] = [];
  let planId = extractPlanIdFromUrn(row.task_urn);
  try {
    const nodeRow = tx.get(
      "SELECT owner_files, plan_id FROM nodes WHERE urn = ? LIMIT 1;",
      row.task_urn
    ) as { owner_files?: string; plan_id?: string } | undefined;
    if (nodeRow?.plan_id) planId = nodeRow.plan_id;
    ownerFiles = parseOwnerFiles(nodeRow?.owner_files);
  } catch {
    // Ignore if nodes table is unavailable.
  }
  if (ownerFiles.length === 0) {
    ownerFiles = parseOwnerFiles(row.baseline_dirty_json);
  }
  return { ownerFiles, planId };
}

function recordReapEpisodeInTx(
  tx: TransactionHandle,
  row: ExpiringLeaseRow,
  nowIso: string,
  reapReason: string
): RecordedLeaseFailureEpisode | null {
  try {
    const { ownerFiles, planId } = resolveOwnerFilesForTask(tx, row);
    const rawSummary =
      `Lease soft-reaped (${reapReason}) for ${row.task_urn} ` +
      `[agent=${row.agent_runtime}, session=${row.session_id}, tier=${row.model_tier}, expired_at=${row.expires_at}]`;
    const redacted = redactSensitiveText(rawSummary);
    const summaryRedacted = redacted.text;
    const provenanceSha = sha256Hex(
      JSON.stringify({
        summary: summaryRedacted,
        kind: "failure",
        failure_pattern: reapReason,
        owner_files: ownerFiles,
        task_urn: row.task_urn,
        plan_id: planId,
        session_id: row.session_id,
        expires_at: row.expires_at,
      })
    );
    const episodeId = episodeKey(`${provenanceSha}|${row.task_urn}|${row.lease_id ?? row.session_id}`);
    const ownerFilesJson = JSON.stringify(ownerFiles);

    tx.run(
      `INSERT OR REPLACE INTO episodic_memory
       (episode_id, kind, summary_redacted, failure_pattern, owner_files, task_urn,
        plan_id, importance_bps, access_count, last_accessed_at, status, reversible,
        provenance_sha256, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'active', 1, ?, ?);`,
      episodeId,
      "failure",
      summaryRedacted,
      reapReason,
      ownerFilesJson,
      row.task_urn,
      planId,
      7000,
      provenanceSha,
      nowIso
    );

    if (row.task_urn) {
      tx.run(
        `INSERT OR REPLACE INTO edges (src_urn, rel, dst_urn, metadata_json)
         VALUES (?, ?, ?, ?);`,
        episodeId,
        "failed_on",
        row.task_urn,
        "{}"
      );
    }
    for (const file of ownerFiles) {
      tx.run(
        `INSERT OR REPLACE INTO edges (src_urn, rel, dst_urn, metadata_json)
         VALUES (?, ?, ?, ?);`,
        episodeId,
        "failed_on",
        `file:${file}`,
        "{}"
      );
    }

    return {
      episode_id: episodeId,
      kind: "failure",
      summary: summaryRedacted,
      failure_pattern: reapReason,
      owner_files: ownerFiles,
      task_urn: row.task_urn,
      plan_id: planId,
      importance_bps: 7000,
      status: "active",
      reversible: true,
      provenance_sha256: provenanceSha,
      recorded_at: nowIso,
    };
  } catch {
    return null;
  }
}

function softReapExpiredLeasesInTx(
  tx: TransactionHandle,
  nowIso: string,
  reapReason = "ttl_expired"
): { count: number; planIds: string[]; episodes: RecordedLeaseFailureEpisode[] } {
  ensureLeaseSoftReapColumns(tx);

  const expiring = tx.all(
    `SELECT lease_id, task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, baseline_dirty_json
     FROM leases WHERE expires_at <= ? AND released = 0;`,
    nowIso
  ) as ExpiringLeaseRow[];

  const upd = tx.run(
    `UPDATE leases SET released = 2, reaped_at = ?, reap_reason = ? WHERE expires_at <= ? AND released = 0;`,
    nowIso,
    reapReason,
    nowIso
  );
  const count = (upd as { changes?: number }).changes ?? expiring.length;

  const episodes: RecordedLeaseFailureEpisode[] = [];
  const planIds = new Set<string>();
  for (const row of expiring) {
    planIds.add(extractPlanIdFromUrn(row.task_urn));
    if (reapReason === "ttl_expired") {
      const ep = recordReapEpisodeInTx(tx, row, nowIso, reapReason);
      if (ep) episodes.push(ep);
    }
  }

  return { count, planIds: [...planIds], episodes };
}

function resolveRepoRootForMirror(store: BrainStorageDriver, explicitRepoRoot?: string): string | null {
  if (explicitRepoRoot) return explicitRepoRoot;
  if (!store.dbPath || store.dbPath === ":memory:") return null;
  const brainDir = dirname(store.dbPath);
  const storePlanDir = dirname(brainDir);
  if (basename(brainDir) === ".brain" && basename(storePlanDir) === ".plan") {
    return dirname(storePlanDir);
  }
  return null;
}

async function appendReapedEpisodesJsonl(
  store: BrainStorageDriver,
  episodes: readonly RecordedLeaseFailureEpisode[],
  explicitRepoRoot?: string
): Promise<void> {
  if (episodes.length === 0) return;
  const repoRoot = resolveRepoRootForMirror(store, explicitRepoRoot);
  if (!repoRoot || !existsSync(join(repoRoot, ".plan"))) return;
  try {
    const filePath = episodeFilePath(repoRoot);
    await mkdir(dirname(filePath), { recursive: true });
    const lines = episodes.map((ep) => JSON.stringify(ep)).join("\n") + "\n";
    await appendFile(filePath, lines, "utf8");
  } catch {
    // Non-fatal: SQLite episodic_memory row is already committed.
  }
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
  const nowIso = resolveClockIso(store, input.nowIso);
  const expiresIso = new Date(Date.parse(nowIso) + ttlSec * 1000).toISOString();

  const baselineJson =
    input.baselineDirtyFiles !== undefined ? JSON.stringify([...input.baselineDirtyFiles]) : "";

  let reapedEpisodes: RecordedLeaseFailureEpisode[] = [];
  const result = store.transactionImmediate((tx) => {
    // Soft-reap expired leases first (retaining audit history & recording episodic failure memory)
    const reaped = softReapExpiredLeasesInTx(tx, nowIso, "ttl_expired");
    reapedEpisodes = reaped.episodes;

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

  await appendReapedEpisodesJsonl(store, reapedEpisodes, input.repoRoot);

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
  if (store.mode === "memory") {
    const nowIso = canonicalUtcIso();
    const rows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json, released
       FROM leases;`
    ) as Array<LeaseRecord & { released?: number }>;
    return rows.find(
      (r) =>
        r.task_urn === taskUrn &&
        r.released === 0 &&
        r.expires_at > nowIso &&
        (sessionId === undefined || r.session_id === sessionId)
    );
  }
  if (sessionId) {
    return store.get(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
       FROM leases WHERE task_urn = ? AND session_id = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND released = 0 LIMIT 1;`,
      taskUrn,
      sessionId
    ) as LeaseRecord | undefined;
  }
  return store.get(
    `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
     FROM leases WHERE task_urn = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND released = 0 ORDER BY acquired_at DESC LIMIT 1;`,
    taskUrn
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
  const now = resolveClockIso(store, nowIso);
  const expiresIso = new Date(Date.parse(now) + ttlSec * 1000).toISOString();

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

interface ActiveLeaseQueryRow extends LeaseRecord {
  readonly db_now?: string;
  readonly ttl_remaining_ms?: number;
  readonly age_ms?: number;
  readonly released?: number;
}

/**
 * List all active (unexpired, unreleased) leases, computing TTL & age in DB clock domain.
 */
export async function listActiveLeases(
  store: BrainStorageDriver,
  nowIso?: string
): Promise<ActiveLease[]> {
  let rows: ActiveLeaseQueryRow[];
  if (store.mode === "memory") {
    const refIso = canonicalUtcIso(nowIso);
    const refMs = Date.parse(refIso);
    const allRows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, released
       FROM leases;`
    ) as ActiveLeaseQueryRow[];
    rows = allRows
      .filter((r) => r.released === 0 && r.expires_at > refIso)
      .sort((a, b) => a.acquired_at.localeCompare(b.acquired_at))
      .map((r) => ({
        ...r,
        db_now: refIso,
        ttl_remaining_ms: Math.round(Date.parse(r.expires_at) - refMs),
        age_ms: Math.round(refMs - Date.parse(r.renewed_at || r.acquired_at)),
      }));
  } else if (nowIso !== undefined) {
    const refIso = canonicalUtcIso(nowIso);
    rows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at,
              ? AS db_now,
              CAST(ROUND((julianday(expires_at) - julianday(?)) * 86400000.0) AS INTEGER) AS ttl_remaining_ms,
              CAST(ROUND((julianday(?) - julianday(renewed_at)) * 86400000.0) AS INTEGER) AS age_ms
       FROM leases WHERE expires_at > ? AND released = 0 ORDER BY acquired_at;`,
      refIso,
      refIso,
      refIso,
      refIso
    ) as ActiveLeaseQueryRow[];
  } else {
    rows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at,
              strftime('%Y-%m-%dT%H:%M:%fZ','now') AS db_now,
              CAST(ROUND((julianday(expires_at) - julianday(strftime('%Y-%m-%dT%H:%M:%fZ','now'))) * 86400000.0) AS INTEGER) AS ttl_remaining_ms,
              CAST(ROUND((julianday(strftime('%Y-%m-%dT%H:%M:%fZ','now')) - julianday(renewed_at)) * 86400000.0) AS INTEGER) AS age_ms
       FROM leases WHERE expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND released = 0 ORDER BY acquired_at;`
    ) as ActiveLeaseQueryRow[];
  }

  return rows.map((r) => ({
    taskUrn: r.task_urn,
    agentRuntime: r.agent_runtime,
    sessionId: r.session_id,
    modelTier: r.model_tier,
    acquiredAt: r.acquired_at,
    expiresAt: r.expires_at,
    renewedAt: r.renewed_at,
    ...(typeof r.ttl_remaining_ms === "number" ? { ttlRemainingMs: r.ttl_remaining_ms } : {}),
    ...(typeof r.age_ms === "number" ? { ageMs: r.age_ms } : {}),
    ...(r.db_now ? { dbNow: r.db_now } : {}),
  }));
}

interface StaleLeaseQueryRow extends LeaseRecord {
  readonly released: number;
  readonly reaped_at?: string;
  readonly reap_reason?: string;
}

/**
 * List soft-reaped leases (`released = 2`) plus any not-yet-reaped expired leases
 * (`released = 0 AND expires_at <= DB now`).
 */
export function listStaleAndReapedLeases(store: BrainStorageDriver): StaleLeaseRecord[] {
  ensureLeaseSoftReapColumns(store);
  let rows: StaleLeaseQueryRow[];

  if (store.mode === "memory") {
    const nowIso = canonicalUtcIso();
    const allRows = store.all(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, released, reaped_at, reap_reason
       FROM leases;`
    ) as StaleLeaseQueryRow[];
    rows = allRows
      .filter((r) => r.released === 2 || (r.released === 0 && r.expires_at <= nowIso))
      .sort((a, b) => b.acquired_at.localeCompare(a.acquired_at));
  } else {
    try {
      rows = store.all(
        `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at,
                released, reaped_at, reap_reason
         FROM leases
         WHERE released = 2 OR (released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ORDER BY acquired_at DESC;`
      ) as StaleLeaseQueryRow[];
    } catch {
      rows = store.all(
        `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, released
         FROM leases
         WHERE released = 2 OR (released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ORDER BY acquired_at DESC;`
      ) as StaleLeaseQueryRow[];
    }
  }

  return rows.map((r) => ({
    taskUrn: r.task_urn,
    agentRuntime: r.agent_runtime,
    sessionId: r.session_id,
    modelTier: r.model_tier,
    acquiredAt: r.acquired_at,
    expiresAt: r.expires_at,
    renewedAt: r.renewed_at,
    released: r.released,
    reapedAt: r.reaped_at ?? "",
    reapReason: r.reap_reason ?? "",
  }));
}

/**
 * Soft-reap expired leases deterministically (`released = 2`, recording `reaped_at`, `reap_reason`,
 * and episodic failure memory).
 */
export async function reapExpiredLeases(
  store: BrainStorageDriver,
  nowIso?: string,
  repoRoot?: string
): Promise<number> {
  const now = resolveClockIso(store, nowIso);
  let count = 0;
  let planIds: string[] = [];
  let episodes: RecordedLeaseFailureEpisode[] = [];

  store.transactionImmediate((tx) => {
    const reaped = softReapExpiredLeasesInTx(tx, now, "ttl_expired");
    count = reaped.count;
    planIds = reaped.planIds;
    episodes = reaped.episodes;
  });

  if (count > 0) {
    await appendReapedEpisodesJsonl(store, episodes, repoRoot);
    for (const planId of planIds) {
      await mirrorLeasesLocal(store, planId, repoRoot);
    }
  }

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


export interface LeaseHandoffInput {
  readonly taskUrn: string;
  readonly fromSessionId: string;
  readonly toSessionId: string;
  readonly toAgentRuntime?: string;
  readonly nextModelTier?: string;
  readonly reason?: string;
  readonly ttlSec?: number;
  readonly nowIso?: string;
  /** Supervisor override: hand off regardless of which session currently holds the lease. */
  readonly force?: boolean;
  readonly repoRoot?: string;
}

export interface LeaseHandoffResult {
  readonly ok: boolean;
  readonly lease?: LeaseRecord;
  readonly previousSessionId?: string;
  readonly handoffCount?: number;
  readonly error?: "LEASE_NOT_FOUND" | "SESSION_MISMATCH" | "INVALID_INPUT";
  readonly existingLease?: LeaseRecord;
}

const LEASE_HANDOFF_PATTERN = "lease_handoff";

function memberNameCandidates(sessionId: string): string[] {
  const out = new Set<string>([sessionId]);
  if (sessionId.startsWith("swarm-")) out.add(sessionId.slice("swarm-".length));
  return [...out];
}

/**
 * Atomically hand an active task lease from one session to another inside a single
 * `BEGIN IMMEDIATE` transaction. Preserves `baseline_dirty_json`, updates matching
 * `swarm_members` rows (name == session id or `swarm-<name>`), and records a handoff episode.
 */
export async function handoffTaskLease(
  store: BrainStorageDriver,
  input: LeaseHandoffInput
): Promise<LeaseHandoffResult> {
  if (!input.taskUrn || !input.toSessionId || (!input.force && !input.fromSessionId)) {
    return { ok: false, error: "INVALID_INPUT" };
  }
  const nowIso = resolveClockIso(store, input.nowIso);
  const ttlSec = input.ttlSec ?? 900;
  const expiresIso = new Date(Date.parse(nowIso) + ttlSec * 1000).toISOString();
  const reason = (input.reason ?? "").trim() || "handoff";

  const result = store.transactionImmediate((tx): LeaseHandoffResult => {
    const existing = tx.get(
      `SELECT task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, baseline_dirty_json
       FROM leases WHERE task_urn = ? AND released = 0 AND (expires_at > ? OR ?) ORDER BY acquired_at DESC LIMIT 1;`,
      input.taskUrn,
      nowIso,
      input.force ? 1 : 0
    ) as LeaseRecord | undefined;

    if (!existing) return { ok: false, error: "LEASE_NOT_FOUND" };
    if (!input.force && existing.session_id !== input.fromSessionId) {
      return { ok: false, error: "SESSION_MISMATCH", existingLease: existing };
    }

    const nextRuntime = input.toAgentRuntime?.trim() || existing.agent_runtime;
    const nextTier = input.nextModelTier?.trim() || existing.model_tier;
    const previousSessionId = existing.session_id;

    // baseline_dirty_json is intentionally NOT touched: the new owner inherits the original baseline.
    const upd = tx.run(
      `UPDATE leases SET session_id = ?, agent_runtime = ?, model_tier = ?, expires_at = ?, renewed_at = ?
       WHERE task_urn = ? AND session_id = ? AND released = 0;`,
      input.toSessionId,
      nextRuntime,
      nextTier,
      expiresIso,
      nowIso,
      input.taskUrn,
      previousSessionId
    );
    if (((upd as { changes?: number }).changes ?? 1) < 1) {
      return { ok: false, error: "LEASE_NOT_FOUND" };
    }

    try {
      const fromNames = memberNameCandidates(previousSessionId);
      tx.run(
        `UPDATE swarm_members SET state = 'waiting', task_urn = '', last_active_at = ?
         WHERE name IN (${fromNames.map(() => "?").join(",")}) AND task_urn = ? AND name NOT IN (${memberNameCandidates(input.toSessionId).map(() => "?").join(",")});`,
        nowIso,
        ...fromNames,
        input.taskUrn,
        ...memberNameCandidates(input.toSessionId)
      );
      const toNames = memberNameCandidates(input.toSessionId);
      tx.run(
        `UPDATE swarm_members SET runtime = ?, model_tier = ?, state = 'working', task_urn = ?, last_active_at = ?
         WHERE name IN (${toNames.map(() => "?").join(",")});`,
        nextRuntime,
        nextTier,
        input.taskUrn,
        nowIso,
        ...toNames
      );
    } catch {
      // swarm_members may not exist on minimal brains.
    }

    let handoffCount = 1;
    try {
      const prior = tx.get(
        "SELECT COUNT(*) AS n FROM episodic_memory WHERE task_urn = ? AND failure_pattern = ?;",
        input.taskUrn,
        LEASE_HANDOFF_PATTERN
      ) as { n?: number } | undefined;
      handoffCount = Number(prior?.n ?? 0) + 1;
      const { ownerFiles, planId } = resolveOwnerFilesForTask(tx, existing);
      const summary = redactSensitiveText(
        `Lease handoff #${handoffCount} for ${input.taskUrn}: ${previousSessionId} -> ${input.toSessionId} ` +
          `[runtime=${nextRuntime}, tier=${existing.model_tier}->${nextTier}, reason=${reason}]`
      ).text;
      const provenanceSha = sha256Hex(
        JSON.stringify({ task: input.taskUrn, from: previousSessionId, to: input.toSessionId, n: handoffCount, at: nowIso })
      );
      const episodeId = episodeKey(`${provenanceSha}|${input.taskUrn}|handoff`);
      tx.run(
        `INSERT OR REPLACE INTO episodic_memory
         (episode_id, kind, summary_redacted, failure_pattern, owner_files, task_urn,
          plan_id, importance_bps, access_count, last_accessed_at, status, reversible,
          provenance_sha256, recorded_at)
         VALUES (?, 'learned', ?, ?, ?, ?, ?, 6000, 0, NULL, 'active', 1, ?, ?);`,
        episodeId,
        summary,
        LEASE_HANDOFF_PATTERN,
        JSON.stringify(ownerFiles),
        input.taskUrn,
        planId,
        provenanceSha,
        nowIso
      );
    } catch {
      // Episode recording is best-effort; the lease handoff itself is committed atomically.
    }

    return {
      ok: true,
      previousSessionId,
      handoffCount,
      lease: {
        ...existing,
        session_id: input.toSessionId,
        agent_runtime: nextRuntime,
        model_tier: nextTier,
        expires_at: expiresIso,
        renewed_at: nowIso,
      },
    };
  });

  if (result.ok) {
    await mirrorLeasesLocal(store, extractPlanIdFromUrn(input.taskUrn), input.repoRoot);
  }
  return result;
}
