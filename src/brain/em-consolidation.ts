/**
 * Episodic Memory — Non-REM Sleep Consolidation.
 *
 * 1. Reversible decay: stale low-salience episodes (older than
 *    `decayOlderThanDays` AND below `minSalienceBps`) are flipped to
 *    `status = 'decayed'` with `reversible = 1` (revivable later).
 * 2. Clustering: recurring `failure_pattern` episodes with >=
 *    `clusterMinOccurrences` occurrences on matching topic/paths are grouped
 *    into `SemanticCandidate[]` and `InvariantRuleProposal[]`.
 * 3. Constitutional Guard (fail-closed): `automatedPromotionAllowed` and
 *    `automatedSelfAccept` are hard-`false`; any candidate whose rule text
 *    or topic contains a weakening pattern targeting a protected gate is
 *    rejected.
 * 4. Persistence: consolidation runs, `semantic_candidates`, and
 *    `invariant_proposals` are persisted atomically to SQLite while preserving
 *    `automated_promotion_allowed = 0` and `automated_self_accept = 0`.
 */

import type { BrainStorageDriver } from "./storage.js";
import { sha256Hex } from "../core/redaction.js";
import {
  asEpisodeRows,
  parseOwnerFiles,
  ConsolidationResult,
  ConsolidationOptions,
  SemanticCandidate,
  InvariantRuleProposal,
  getDefaultDecayDays,
  getDefaultMinSalience,
  getDefaultClusterMin,
  isWeakeningPattern,
  targetsProtectedGate,
  PROTECTED_GATES,
} from "./em-types.js";

const CONSOLIDATION_TABLES_DDL = `
CREATE TABLE IF NOT EXISTS consolidation_runs (
  run_id TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL,
  decayed_count INTEGER NOT NULL DEFAULT 0,
  candidate_count INTEGER NOT NULL DEFAULT 0,
  proposal_count INTEGER NOT NULL DEFAULT 0,
  rejected_proposal_count INTEGER NOT NULL DEFAULT 0,
  automated_promotion_allowed INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS semantic_candidates (
  candidate_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  matched_paths_json TEXT NOT NULL DEFAULT '[]',
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  representative_summary TEXT NOT NULL DEFAULT '',
  cluster_episodes_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invariant_proposals (
  proposal_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_text TEXT NOT NULL,
  source_episodes_json TEXT NOT NULL DEFAULT '[]',
  automated_promotion_allowed INTEGER NOT NULL DEFAULT 0,
  automated_self_accept INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_human_review',
  rejected INTEGER NOT NULL DEFAULT 0,
  rejection_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`;

export interface PersistedConsolidationRun {
  readonly run_id: string;
  readonly recorded_at: string;
  readonly decayed_count: number;
  readonly candidate_count: number;
  readonly proposal_count: number;
  readonly rejected_proposal_count: number;
  readonly automated_promotion_allowed: boolean;
  readonly summary: {
    readonly decayed_ids: string[];
    readonly candidate_ids: string[];
    readonly proposal_ids: string[];
  };
}

export interface PersistedSemanticCandidate extends SemanticCandidate {
  readonly run_id: string;
  readonly updated_at: string;
}

export interface PersistedInvariantProposal extends InvariantRuleProposal {
  readonly run_id: string;
  readonly status: "pending_human_review" | "rejected";
  readonly created_at: string;
}

export function ensureConsolidationTables(store: BrainStorageDriver): void {
  store.exec(CONSOLIDATION_TABLES_DDL);
}

function safeParseStringArray(raw: string | undefined | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function shouldDecay(row: ReturnType<typeof asEpisodeRows>[number], cutoff: string, minSalience: number): boolean {
  if (row.status !== "active") return false;
  const recordedMs = row.recorded_at ? new Date(row.recorded_at).getTime() : 0;
  const isStale = recordedMs > 0 && new Date(recordedMs) < new Date(cutoff);
  const isLowSalience = (row.importance_bps ?? 0) < minSalience;
  return isStale && isLowSalience;
}

function applyDecay(store: BrainStorageDriver, decayed: ConsolidationResult["decayed"]): void {
  store.transactionImmediate((tx) => {
    for (const ep of decayed) {
      tx.run(
        `UPDATE episodic_memory
         SET status = 'decayed', reversible = 1
         WHERE episode_id = ? AND status = 'active';`,
        ep.episode_id
      );
    }
  });
}

function buildClusters(activeRows: ReturnType<typeof asEpisodeRows>) {
  const clusters = new Map<string, ReturnType<typeof asEpisodeRows>>();
  for (const row of activeRows) {
    const topic = (row.failure_pattern || row.kind || "general").toLowerCase().trim();
    const key = topic || "general";
    const existing = clusters.get(key) ?? [];
    existing.push(row);
    clusters.set(key, existing);
  }
  return clusters;
}

function createCandidate(
  topic: string,
  clusterRows: ReturnType<typeof asEpisodeRows>
): { candidate: SemanticCandidate; episodeIds: string[] } {
  const matchedPaths = new Set<string>();
  const episodeIds: string[] = [];
  let maxImportance = 0;
  let representative = clusterRows[0];
  for (const row of clusterRows) {
    episodeIds.push(row.episode_id);
    for (const f of parseOwnerFiles(row.owner_files)) matchedPaths.add(f);
    if ((row.importance_bps ?? 0) > maxImportance) {
      maxImportance = row.importance_bps ?? 0;
      representative = row;
    }
  }
  const candidate: SemanticCandidate = {
    candidate_id: `candidate:${sha256Hex(topic + "|" + [...matchedPaths].sort().join(","))}`,
    topic,
    matched_paths: [...matchedPaths].sort(),
    occurrence_count: clusterRows.length,
    representative_summary: representative.summary_redacted,
    cluster_episodes: episodeIds,
  };
  return { candidate, episodeIds };
}

function createProposal(
  topic: string,
  episodeIds: string[],
  representativeSummary: string
): InvariantRuleProposal {
  const ruleId = `INV-auto-${sha256Hex(topic).slice(0, 8)}`;
  const ruleText = `Auto-proposed rule for recurring failure pattern '${topic}' (${episodeIds.length} occurrences).`;
  const combined = `${ruleText} ${topic} ${representativeSummary}`;
  const hasWeakening = isWeakeningPattern(combined);
  const targetsProtected = targetsProtectedGate(combined);

  let rejected = false;
  let rejectionReason: string | undefined;
  if (hasWeakening && targetsProtected) {
    rejected = true;
    rejectionReason = `proposal weakens protected gate(s): ${PROTECTED_GATES.join(", ")}`;
  }
  const sortedEpisodeKey = [...episodeIds].sort().join(",");
  return {
    proposal_id: `proposal:${sha256Hex(`${ruleId}|${sortedEpisodeKey}`)}`,
    rule_id: ruleId,
    rule_text: ruleText,
    source_episodes: episodeIds,
    automated_promotion_allowed: false,
    automated_self_accept: false,
    rejected,
    rejection_reason: rejectionReason,
  };
}

function persistConsolidationRun(
  store: BrainStorageDriver,
  decayed: ConsolidationResult["decayed"],
  candidates: readonly SemanticCandidate[],
  proposals: readonly InvariantRuleProposal[]
): string {
  ensureConsolidationTables(store);

  const recordedAt = new Date().toISOString();
  const runSeed = [
    recordedAt,
    decayed.map((d) => d.episode_id).sort().join(","),
    candidates.map((c) => c.candidate_id).sort().join(","),
    proposals.map((p) => p.proposal_id).sort().join(","),
  ].join("|");
  const runId = `consolidation:${sha256Hex(runSeed).slice(0, 16)}`;
  const rejectedCount = proposals.filter((p) => p.rejected).length;
  const summaryJson = JSON.stringify({
    decayed_ids: decayed.map((d) => d.episode_id),
    candidate_ids: candidates.map((c) => c.candidate_id),
    proposal_ids: proposals.map((p) => p.proposal_id),
  });

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT OR REPLACE INTO consolidation_runs
       (run_id, recorded_at, decayed_count, candidate_count, proposal_count,
        rejected_proposal_count, automated_promotion_allowed, summary_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      runId,
      recordedAt,
      decayed.length,
      candidates.length,
      proposals.length,
      rejectedCount,
      0,
      summaryJson
    );

    for (const candidate of candidates) {
      tx.run(
        `INSERT OR REPLACE INTO semantic_candidates
         (candidate_id, run_id, topic, matched_paths_json, occurrence_count,
          representative_summary, cluster_episodes_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        candidate.candidate_id,
        runId,
        candidate.topic,
        JSON.stringify(candidate.matched_paths),
        candidate.occurrence_count,
        candidate.representative_summary,
        JSON.stringify(candidate.cluster_episodes),
        recordedAt
      );
    }

    for (const proposal of proposals) {
      // Fail-closed Constitutional Guard: never allow automated promotion or self-accept.
      const status = proposal.rejected ? "rejected" : "pending_human_review";
      tx.run(
        `INSERT OR REPLACE INTO invariant_proposals
         (proposal_id, run_id, rule_id, rule_text, source_episodes_json,
          automated_promotion_allowed, automated_self_accept, status,
          rejected, rejection_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        proposal.proposal_id,
        runId,
        proposal.rule_id,
        proposal.rule_text,
        JSON.stringify(proposal.source_episodes),
        0,
        0,
        status,
        proposal.rejected ? 1 : 0,
        proposal.rejection_reason ?? "",
        recordedAt
      );
    }

    try {
      tx.run(
        `INSERT INTO brain_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        "last_consolidation_run_id",
        runId
      );
      tx.run(
        `INSERT INTO brain_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        "last_consolidation_at",
        recordedAt
      );
    } catch {
      // Partial stores without brain_meta ignore metadata bookkeeping.
    }
  });

  return runId;
}

export function listConsolidationRuns(
  store: BrainStorageDriver,
  limit = 20
): PersistedConsolidationRun[] {
  ensureConsolidationTables(store);
  const rows = store.all<{
    run_id: string;
    recorded_at: string;
    decayed_count: number;
    candidate_count: number;
    proposal_count: number;
    rejected_proposal_count: number;
    automated_promotion_allowed: number;
    summary_json: string;
  }>(
    `SELECT run_id, recorded_at, decayed_count, candidate_count, proposal_count,
            rejected_proposal_count, automated_promotion_allowed, summary_json
     FROM consolidation_runs
     ORDER BY recorded_at DESC
     LIMIT ?;`,
    limit
  );
  return rows.map((row) => {
    let parsed: { decayed_ids?: string[]; candidate_ids?: string[]; proposal_ids?: string[] } = {};
    try {
      parsed = JSON.parse(row.summary_json) as typeof parsed;
    } catch {
      parsed = {};
    }
    return {
      run_id: row.run_id,
      recorded_at: row.recorded_at,
      decayed_count: row.decayed_count,
      candidate_count: row.candidate_count,
      proposal_count: row.proposal_count,
      rejected_proposal_count: row.rejected_proposal_count,
      automated_promotion_allowed: false,
      summary: {
        decayed_ids: Array.isArray(parsed.decayed_ids) ? parsed.decayed_ids : [],
        candidate_ids: Array.isArray(parsed.candidate_ids) ? parsed.candidate_ids : [],
        proposal_ids: Array.isArray(parsed.proposal_ids) ? parsed.proposal_ids : [],
      },
    };
  });
}

export function listPersistedSemanticCandidates(
  store: BrainStorageDriver,
  limit = 50
): PersistedSemanticCandidate[] {
  ensureConsolidationTables(store);
  const rows = store.all<{
    candidate_id: string;
    run_id: string;
    topic: string;
    matched_paths_json: string;
    occurrence_count: number;
    representative_summary: string;
    cluster_episodes_json: string;
    updated_at: string;
  }>(
    `SELECT candidate_id, run_id, topic, matched_paths_json, occurrence_count,
            representative_summary, cluster_episodes_json, updated_at
     FROM semantic_candidates
     ORDER BY occurrence_count DESC, updated_at DESC
     LIMIT ?;`,
    limit
  );
  return rows.map((row) => ({
    candidate_id: row.candidate_id,
    run_id: row.run_id,
    topic: row.topic,
    matched_paths: safeParseStringArray(row.matched_paths_json),
    occurrence_count: row.occurrence_count,
    representative_summary: row.representative_summary,
    cluster_episodes: safeParseStringArray(row.cluster_episodes_json),
    updated_at: row.updated_at,
  }));
}

export function listPersistedInvariantProposals(
  store: BrainStorageDriver,
  limit = 50
): PersistedInvariantProposal[] {
  ensureConsolidationTables(store);
  const rows = store.all<{
    proposal_id: string;
    run_id: string;
    rule_id: string;
    rule_text: string;
    source_episodes_json: string;
    automated_promotion_allowed: number;
    automated_self_accept: number;
    status: string;
    rejected: number;
    rejection_reason: string;
    created_at: string;
  }>(
    `SELECT proposal_id, run_id, rule_id, rule_text, source_episodes_json,
            automated_promotion_allowed, automated_self_accept, status,
            rejected, rejection_reason, created_at
     FROM invariant_proposals
     ORDER BY created_at DESC
     LIMIT ?;`,
    limit
  );
  return rows.map((row) => ({
    proposal_id: row.proposal_id,
    run_id: row.run_id,
    rule_id: row.rule_id,
    rule_text: row.rule_text,
    source_episodes: safeParseStringArray(row.source_episodes_json),
    automated_promotion_allowed: false,
    automated_self_accept: false,
    status: row.rejected === 1 ? "rejected" : "pending_human_review",
    rejected: row.rejected === 1,
    rejection_reason: row.rejection_reason || undefined,
    created_at: row.created_at,
  }));
}

export function runNonRemSleepConsolidation(
  store: BrainStorageDriver,
  options: ConsolidationOptions = {}
): ConsolidationResult {
  const decayDays = options.decayOlderThanDays ?? getDefaultDecayDays();
  const minSalience = options.minSalienceBps ?? getDefaultMinSalience();
  const clusterMin = options.clusterMinOccurrences ?? getDefaultClusterMin();
  const cutoff = new Date(Date.now() - decayDays * 86_400_000).toISOString();

  const rows = asEpisodeRows(
    store.all(
      `SELECT episode_id, kind, summary_redacted, failure_pattern, owner_files,
              task_urn, plan_id, importance_bps, access_count, last_accessed_at,
              status, reversible, provenance_sha256, recorded_at
       FROM episodic_memory;`
    )
  );

  // --- 1. Reversible decay -----------------------------------------------
  const decayed: ConsolidationResult["decayed"] = [];
  for (const row of rows) {
    if (shouldDecay(row, cutoff, minSalience)) {
      decayed.push({ episode_id: row.episode_id, summary: row.summary_redacted });
    }
  }
  applyDecay(store, decayed);

  // --- 2. Clustering -----------------------------------------------------
  const decayedIds = new Set(decayed.map((d) => d.episode_id));
  const activeRows = rows.filter(
    (r) => r.status === "active" && !decayedIds.has(r.episode_id) && r.kind === "failure"
  );
  const clusters = buildClusters(activeRows);

  const candidates: SemanticCandidate[] = [];
  const proposals: InvariantRuleProposal[] = [];

  for (const [topic, clusterRows] of clusters) {
    if (clusterRows.length < clusterMin) continue;

    const { candidate, episodeIds } = createCandidate(topic, clusterRows);
    candidates.push(candidate);
    proposals.push(createProposal(topic, episodeIds, candidate.representative_summary));
  }

  // --- 3. Persist consolidation run + candidates + proposals -------------
  persistConsolidationRun(store, decayed, candidates, proposals);

  return { decayed, candidates, proposals };
}