/**
 * Episodic Memory — recallPitfallsForPaths.
 * Ranks active pitfall episodes by overlap with the given owner files,
 * weighted by `importance_bps` and recency. Bumps `access_count` and
 * `last_accessed_at` on every recalled episode.
 */

import type { BrainStorageDriver } from "./storage.js";
import { globMatchesPath, globsMayOverlap, normalizeRepoPath } from "../core/paths.js";
import { asEpisodeRows, parseOwnerFiles, PitfallMatch } from "./em-types.js";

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

const GLOB_CHAR_RE = /[*?]/;

function safeNormalizePath(raw: string): string {
  try {
    return normalizeRepoPath(raw);
  } catch {
    return raw.replace(/\\/g, "/");
  }
}

function safeGlobMatch(pattern: string, filePath: string): boolean {
  try {
    return globMatchesPath(pattern, filePath);
  } catch {
    return false;
  }
}

function safeGlobsOverlap(a: string, b: string): boolean {
  try {
    return globsMayOverlap(a, b);
  } catch {
    return false;
  }
}

function episodePathMatches(
  epFile: string,
  exactTargets: ReadonlySet<string>,
  globTargets: readonly string[]
): boolean {
  const normalizedEp = safeNormalizePath(epFile);
  if (exactTargets.has(normalizedEp.toLowerCase())) return true;
  const epIsGlob = GLOB_CHAR_RE.test(normalizedEp);
  if (epIsGlob) {
    for (const exact of exactTargets) {
      if (safeGlobMatch(normalizedEp, exact)) return true;
    }
    for (const glob of globTargets) {
      if (safeGlobsOverlap(normalizedEp, glob)) return true;
    }
    return false;
  }
  return globTargets.some((glob) => safeGlobMatch(glob, normalizedEp));
}

export function recallPitfallsForPaths(
  store: BrainStorageDriver,
  ownerFiles: readonly string[],
  limit = 3,
  ownerGlobs: readonly string[] = []
): PitfallMatch[] {
  const exactTargets = new Set<string>();
  const globTargets: string[] = [];
  for (const entry of [...ownerFiles, ...ownerGlobs]) {
    if (!entry) continue;
    const norm = safeNormalizePath(entry);
    if (GLOB_CHAR_RE.test(norm)) {
      globTargets.push(norm);
    } else {
      exactTargets.add(norm.toLowerCase());
    }
  }
  const rows = fetchActiveEpisodes(store);

  const scored: PitfallMatch[] = [];
  for (const row of rows) {
    const epFiles = parseOwnerFiles(row.owner_files);
    const overlap = epFiles.filter((f) => episodePathMatches(f, exactTargets, globTargets)).length;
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