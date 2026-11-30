/**
 * Reindex — loads episodic memory from .plan/memory/episodes.jsonl
 * and builds episode rows + edges.
 */

import { join } from "node:path";
import type { EpisodeLine, EdgeRow, EpisodeRow } from "./ri-types.js";
import {
  parseEpisodes,
  readTextIfExists,
  createEpisodeRow,
  createEpisodeTaskEdge,
  createEpisodeFileEdge,
} from "./ri-types.js";

export interface EpisodeGraphOutput {
  episodeRows: EpisodeRow[];
  edges: EdgeRow[];
  episodeCount: number;
}

export async function buildEpisodesFromJsonl(repoRoot: string): Promise<EpisodeGraphOutput> {
  const episodesPath = join(repoRoot, ".plan", "memory", "episodes.jsonl");
  const episodesContent = await readTextIfExists(episodesPath);
  const episodes = parseEpisodes(episodesContent);

  const episodeRows: EpisodeRow[] = [];
  const edges: EdgeRow[] = [];

  for (const ep of episodes) {
    const row = createEpisodeRow(ep);
    episodeRows.push(row);

    if (ep.task_urn) {
      edges.push(createEpisodeTaskEdge(row.episode_id, ep.task_urn, ep.kind ?? "failure"));
    }
    for (const file of Array.isArray(ep.owner_files) ? ep.owner_files : []) {
      edges.push(createEpisodeFileEdge(row.episode_id, file));
    }
  }

  return { episodeRows, edges, episodeCount: episodes.length };
}