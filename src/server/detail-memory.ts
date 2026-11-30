/**
 * GET /api/memory/pitfalls — read-only episodic memory pitfalls for a task or paths.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { discoverPlans } from "../core/loader.js";
import { redactSensitiveText } from "../core/redaction.js";
import { parseQueryParams, sendJson, type MutableServerState } from "./detail-shared.js";

interface EpisodeRow {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary_redacted: string;
  readonly failure_pattern: string;
  readonly owner_files: string;
  readonly importance_bps: number;
}

interface ScoredEpisode {
  episode_id: string;
  kind: string;
  summary: string;
  failure_pattern: string;
  owner_files: string[];
  score: number;
  path_overlap_count: number;
}

function queryEpisodesByFiles(state: MutableServerState, pathKeys: readonly string[]): EpisodeRow[] {
  const placeholders = pathKeys.map(() => "?").join(", ");
  return state.store.all(
    `SELECT DISTINCT em.episode_id, em.kind, em.summary_redacted, em.failure_pattern,
            em.owner_files, em.importance_bps
     FROM edges e
     JOIN episodic_memory em ON em.episode_id = e.src_urn
     WHERE e.rel = 'failed_on'
       AND e.dst_urn IN (${placeholders})
       AND em.status = 'active';`,
    ...pathKeys
  ) as EpisodeRow[];
}

function scoreEpisodes(rows: readonly EpisodeRow[], matchPaths: readonly string[]): ScoredEpisode[] {
  const normalized = matchPaths.map((p) => p.toLowerCase());
  const scored: ScoredEpisode[] = rows.map((row) => {
    const epFiles = JSON.parse(row.owner_files || "[]") as string[];
    const overlap = epFiles.filter((f) => normalized.includes(f.toLowerCase())).length;
    return {
      episode_id: row.episode_id,
      kind: row.kind,
      summary: row.summary_redacted,
      failure_pattern: row.failure_pattern,
      owner_files: epFiles,
      score: overlap * 100 + row.importance_bps / 100,
      path_overlap_count: overlap,
    };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 20);
}

async function findTaskOwnerFiles(repoRoot: string, taskUrn: string): Promise<string[]> {
  const bundles = await discoverPlans(repoRoot);
  for (const bundle of bundles) {
    for (const wave of bundle.waves) {
      const task = wave.tasks.find((t) => t.urn === taskUrn);
      if (task) return [...task.governance.owner_files];
    }
  }
  return [];
}

function redactEpisodes(episodes: readonly ScoredEpisode[]): ScoredEpisode[] {
  return episodes.map((r) => ({
    ...r,
    summary: redactSensitiveText(r.summary).text,
    failure_pattern: redactSensitiveText(r.failure_pattern).text,
  }));
}

/**
 * GET /api/memory/pitfalls?task_urn=&paths=
 * Returns episodic memory pitfalls for a task or paths.
 * Read-only — does NOT increment access_count or consolidate episodes.
 */
export async function handleMemoryPitfalls(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const taskUrn = params.task_urn;
  const pathsParam = params.paths;
  const paths = pathsParam ? pathsParam.split(",").map((p) => p.trim()).filter(Boolean) : [];

  if (!taskUrn && paths.length === 0) {
    sendJson(res, 400, { ok: false, error: "task_urn or paths is required" });
    return;
  }

  let results: ScoredEpisode[] = [];
  if (paths.length > 0) {
    const pathKeys = paths.map((p) => `file:${p.toLowerCase()}`);
    results = scoreEpisodes(queryEpisodesByFiles(state, pathKeys), paths);
  } else if (taskUrn) {
    const ownerFiles = await findTaskOwnerFiles(state.repoRoot, taskUrn);
    if (ownerFiles.length > 0) {
      const pathKeys = ownerFiles.map((p) => `file:${p.toLowerCase()}`);
      results = scoreEpisodes(queryEpisodesByFiles(state, pathKeys), ownerFiles);
    }
  }

  const episodes = redactEpisodes(results);
  sendJson(res, 200, {
    taskUrn: taskUrn ?? null,
    paths,
    episodes,
    count: episodes.length,
  });
}
