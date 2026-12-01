/**
 * T13 — Deterministic Git-to-SQLite reindexer (public barrel).
 *
 * Decomposed into cohesive modules:
 *   - `ri-types.ts`          — shared row types, edge/node builders, parsers.
 *   - `ri-graph-builder.ts`  — builds nodes/edges/FTS from plan bundles.
 *   - `ri-episodes.ts`       — loads episodic memory from episodes.jsonl.
 *   - `ri-proofs.ts`         — loads evidence proofs from per-plan dirs.
 *   - `ri-writer.ts`         — writes built graph to SQLite (single transaction).
 *   - `ri-reindex.ts`        — `reindexBrainFromRepo` (orchestrator).
 *
 * Rebuilds nodes, edges, fts_index, and proof_ledger from repo plans inside
 * a single transaction while preserving live unexpired leases. Never mutates
 * any Git-tracked file.
 */

export {
  // Types
  GRAPH_RELATIONS,
  type GraphRelation,
  type EdgeRow,
  type NodeRow,
  type EpisodeLine,
  type ReindexProofEnvelope,
  type ProofRow,
  type EpisodeRow,
  type ReindexOptions,
  type ReindexResult,
  // Parsers / helpers
  safeJson,
  loadInvariantRuleIds,
  parseEpisodes,
  loadProofLedgers,
  readTextIfExists,
  readInvariantsContent,
  // Builders
  createPlanNode,
  createInvariantNode,
  createPlanDocEdge,
  createDocEdge,
  createParentOfEdge,
  createDependsOnEdge,
  createOwnsFileEdge,
  createReadsFileEdge,
  createGovernedByEdge,
  createDocumentsEdge,
  createEpisodeTaskEdge,
  createEpisodeFileEdge,
  createProofEdge,
  createFtsRow,
  createEpisodeRow,
  createProofRow,
} from "./ri-types.js";

export {
  buildGraphFromBundles,
  type BuildGraphInput,
  type BuildGraphOutput,
} from "./ri-graph-builder.js";

export {
  buildEpisodesFromJsonl,
  type EpisodeGraphOutput,
} from "./ri-episodes.js";

export {
  buildProofsFromEvidence,
  type ProofGraphOutput,
} from "./ri-proofs.js";

export {
  writeGraphTransaction,
  type WriteGraphInput,
} from "./ri-writer.js";

export { reindexBrainFromRepo } from "./ri-reindex.js";