/**
 * Episodic Memory — recallPitfallsForPaths.
 * Ranks active pitfall episodes by overlap with the given owner files,
 * weighted by `importance_bps` and recency. Bumps `access_count` and
 * `last_accessed_at` on every recalled episode.
 */

import type { BrainStorageDriver } from "./storage.js";
import { asEpisodeRows, parseOwnerFiles, PitfallMatch } from "./em-types.js";

const RRF_K = 60;

function computeRecency(recordedAt: string): number {
  const now = new Date().toISOString();
  if (!recordedAt) return 0;
  const recordedMs = new Date(recordedAt).getTime();
  const nowMs = new Date(now).getTime();
  const daysOld = Math.max(0, (nowMs - recordedMs) / 86_400_000);
  return 1 / (1 + daysOld);
}

function computeScore(overlap: number, importanceBps: number, recency: number): number {
  // Composite: path overlap (dominant), importance_bps, recency (RRF-style).
  return overlap * 100 + (importanceBps / 100) + recency * 10;
}

function fetchActiveEpisodes(store: BrainStorageDriver) {
  return asEpisodeRows(
    store.all(
      `SELECT episode_id, kind, summary_redacted, failure_pattern, owner_files,
              task_urn, plan_id, importance_bps, access_count, last_accessed_at,
              status, reversible, provenance_sha256, recorded_at
       FROM episodic_memory
       WHERE status = 'active';`
    )
  );
}

function bumpAccessCounts(store: BrainStorageDriver, matches: PitfallMatch[]): void {
  const now = new Date().toISOString();
  store.transactionImmediate((tx) => {
    for (const match of matches) {
      tx.run(
        `UPDATE episodic_memory
         SET access_count = access_count + 1, last_accessed_at = ?
         WHERE episode_id = ?;`,
        now,
        match.episode_id
      );
    }
  });
}

export function recallPitfallsForPaths(
  store: BrainStorageDriver,
  ownerFiles: readonly string[],
  limit = 3
): PitfallMatch[] {
  const files = new Set(ownerFiles.map((f) => f.toLowerCase()));
  const rows = fetchActiveEpisodes(store);

  const scored: PitfallMatch[] = [];
  for (const row of rows) {
    const epFiles = parseOwnerFiles(row.owner_files);
    const overlap = epFiles.filter((f) => files.has(f.toLowerCase())).length;
    if (overlap === 0) continue;

    const recency = computeRecency(row.recorded_at);
    const score = computeScore(overlap, row.importance_bps ?? 0, recency);

    scored.push({
      episode_id: row.episode_id,
      kind: row.kind,
      summary: row.summary_redacted,
      failure_pattern: row.failure_pattern,
      owner_files: epFiles,
      score,
      path_overlap_count: overlap,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);

  // Bump access_count and last_accessed_at on every recalled episode.
  bumpAccessCounts(store, top);

  return top;
}