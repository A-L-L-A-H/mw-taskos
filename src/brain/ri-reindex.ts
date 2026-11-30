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
  const { episodeRows, edges: episodeEdges, episodeCount } = await buildEpisodesFromJsonl(repoRoot);
  edges.push(...episodeEdges);

  // 3. Load proofs from evidence files
  const { proofRows, edges: proofEdges, proofCount } = await buildProofsFromEvidence(repoRoot);
  edges.push(...proofEdges);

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