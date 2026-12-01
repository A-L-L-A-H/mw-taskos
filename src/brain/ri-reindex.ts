/**
 * Reindex — executes the full reindex transaction.
 */

import type { BrainStorageDriver } from "./storage.js";
import { initializeBrainSchema } from "./schema.js";
import { buildGraphFromBundles } from "./ri-graph-builder.js";
import { buildEpisodesFromJsonl } from "./ri-episodes.js";
import { buildProofsFromEvidence } from "./ri-proofs.js";
import { writeGraphTransaction, type WriteGraphInput } from "./ri-writer.js";
import type { ReindexResult, ReindexOptions } from "./ri-types.js";

export async function reindexBrainFromRepo(
  store: BrainStorageDriver,
  repoRoot: string,
  options: ReindexOptions = {}
): Promise<ReindexResult> {
  const startedAt = process.hrtime.bigint();

  initializeBrainSchema(store);

  // 1. Build graph from plan bundles
  const { nodes, edges, ftsRows, invariantIds, bundleCount } = await buildGraphFromBundles({
    repoRoot,
    planIdFilter: options.planId,
  });

  // 2. Load episodes from JSONL
  const { episodeRows: allEpisodes, edges: allEpisodeEdges, episodeCount: rawEpisodeCount } =
    await buildEpisodesFromJsonl(repoRoot);
  const episodeRows = options.planId
    ? allEpisodes.filter((ep) => ep.plan_id === options.planId)
    : allEpisodes;
  const scopedEpisodeUrns = new Set(episodeRows.map((ep) => ep.episode_id));
  const episodeEdges = options.planId
    ? allEpisodeEdges.filter((e) => scopedEpisodeUrns.has(e.src_urn) || scopedEpisodeUrns.has(e.dst_urn))
    : allEpisodeEdges;
  edges.push(...episodeEdges);

  // 3. Load proofs from evidence files
  const { proofRows: allProofs, edges: allProofEdges, proofCount: rawProofCount } =
    await buildProofsFromEvidence(repoRoot);
  const proofRows = options.planId
    ? allProofs.filter((pr) => pr.plan_id === options.planId)
    : allProofs;
  const scopedTaskUrns = new Set(nodes.map((n) => n.urn));
  const proofEdges = options.planId
    ? allProofEdges.filter((e) => scopedTaskUrns.has(e.src_urn) || scopedTaskUrns.has(e.dst_urn))
    : allProofEdges;
  edges.push(...proofEdges);

  const episodeCount = options.planId ? episodeRows.length : rawEpisodeCount;
  const proofCount = options.planId ? proofRows.length : rawProofCount;
  const nodeCount = nodes.length + invariantIds.length;
  const edgeCount = edges.length;

  writeGraphTransaction(store, {
    nodes,
    edges,
    ftsRows,
    proofRows,
    episodeRows,
    invariantIds,
    bundleCount,
    nodeCount,
    edgeCount,
    planIdFilter: options.planId,
  });

  const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
  return {
    nodeCount,
    edgeCount,
    ftsCount: ftsRows.length,
    proofCount,
    episodeCount,
    durationMs,
  };
}