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
  episodeIds: string[]
): InvariantRuleProposal {
  const ruleId = `INV-auto-${sha256Hex(topic).slice(0, 8)}`;
  const ruleText = `Auto-proposed rule for recurring failure pattern '${topic}' (${episodeIds.length} occurrences).`;
  const hasWeakening = isWeakeningPattern(ruleText) || isWeakeningPattern(topic);
  const targetsProtected = targetsProtectedGate(ruleText);

  let rejected = false;
  let rejectionReason: string | undefined;
  if (hasWeakening && targetsProtected) {
    rejected = true;
    rejectionReason = `proposal weakens protected gate(s): ${PROTECTED_GATES.join(", ")}`;
  }
  return {
    proposal_id: `proposal:${sha256Hex(ruleId + "|" + Date.now().toString())}`,
    rule_id: ruleId,
    rule_text: ruleText,
    source_episodes: episodeIds,
    automated_promotion_allowed: false,
    automated_self_accept: false,
    rejected,
    rejection_reason: rejectionReason,
  };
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
  const activeRows = rows.filter((r) => r.status === "active" && r.kind === "failure");
  const clusters = buildClusters(activeRows);

  const candidates: SemanticCandidate[] = [];
  const proposals: InvariantRuleProposal[] = [];

  for (const [topic, clusterRows] of clusters) {
    if (clusterRows.length < clusterMin) continue;

    const { candidate, episodeIds } = createCandidate(topic, clusterRows);
    candidates.push(candidate);
    proposals.push(createProposal(topic, episodeIds));
  }

  return { decayed, candidates, proposals };
}