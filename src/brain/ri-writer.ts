/**
 * Reindex — transaction writer (writes built graph to SQLite inside a single
 * transaction, preserving live leases). Split into small helpers.
 */

import type { BrainStorageDriver, TransactionHandle } from "./storage.js";
import { BRAIN_SCHEMA_VERSION } from "./schema.js";
import type { NodeRow, EdgeRow, ProofRow, EpisodeRow } from "./ri-types.js";

export interface WriteGraphInput {
  nodes: NodeRow[];
  edges: EdgeRow[];
  ftsRows: Array<{ urn: string; kind: string; plan_id: string; title: string; body: string }>;
  proofRows: ProofRow[];
  episodeRows: EpisodeRow[];
  invariantIds: string[];
  bundleCount: number;
  nodeCount: number;
  edgeCount: number;
  planIdFilter?: string;
}

const INSERT_NODE_SQL =
  `INSERT OR REPLACE INTO nodes
   (urn, kind, code, title, plan_id, wave_id, status, delivery_stage, owner_files, metadata_json)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`;
const INSERT_EDGE_SQL =
  `INSERT OR IGNORE INTO edges (src_urn, rel, dst_urn, metadata_json) VALUES (?, ?, ?, ?);`;
const INSERT_FTS_SQL =
  `INSERT INTO fts_index (urn, kind, plan_id, title, body) VALUES (?, ?, ?, ?, ?);`;
const INSERT_PROOF_SQL =
  `INSERT OR REPLACE INTO proof_ledger
   (envelope_sha256, task_urn, task_code, plan_id, wave_id,
    verify_exit_code, parent_proof_hashes, merkle_root, evidence_json)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`;
const INSERT_EPISODE_SQL =
  `INSERT OR REPLACE INTO episodic_memory
   (episode_id, kind, summary_redacted, failure_pattern, owner_files,
    task_urn, plan_id, importance_bps, provenance_sha256, status)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`;

function preserveLiveLeases(tx: TransactionHandle): void {
  tx.exec(
    "CREATE TEMP TABLE IF NOT EXISTS _live_leases AS SELECT * FROM leases " +
      "WHERE released = 0 AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now');"
  );
}

function clearTables(tx: TransactionHandle, planIdFilter?: string): void {
  if (planIdFilter) {
    tx.run("DELETE FROM fts_index WHERE plan_id = ?;", planIdFilter);
    tx.run(
      "DELETE FROM edges WHERE src_urn IN (SELECT urn FROM nodes WHERE plan_id = ?) OR dst_urn IN (SELECT urn FROM nodes WHERE plan_id = ?);",
      planIdFilter,
      planIdFilter
    );
    tx.run("DELETE FROM nodes WHERE plan_id = ?;", planIdFilter);
    tx.run("DELETE FROM proof_ledger WHERE plan_id = ?;", planIdFilter);
    tx.run("DELETE FROM episodic_memory WHERE plan_id = ?;", planIdFilter);
    return;
  }
  tx.exec("DELETE FROM fts_index;");
  tx.exec("DELETE FROM edges;");
  tx.exec("DELETE FROM nodes;");
  tx.exec("DELETE FROM proof_ledger;");
  tx.exec("DELETE FROM episodic_memory;");
}

function insertNodes(tx: TransactionHandle, nodes: NodeRow[], invariantIds: string[]): void {
  for (const node of nodes) {
    tx.run(
      INSERT_NODE_SQL,
      node.urn,
      node.kind,
      node.code,
      node.title,
      node.plan_id,
      node.wave_id,
      node.status,
      node.delivery_stage,
      node.owner_files,
      node.metadata_json
    );
  }
  for (const invId of invariantIds) {
    tx.run(
      INSERT_NODE_SQL,
      `urn:mw:inv:${invId}`,
      "invariant",
      invId,
      invId,
      "",
      "",
      "active",
      "na",
      "[]",
      "{}"
    );
  }
}

function insertEdges(tx: TransactionHandle, edges: EdgeRow[]): void {
  for (const edge of edges) {
    tx.run(INSERT_EDGE_SQL, edge.src_urn, edge.rel, edge.dst_urn, edge.metadata_json);
  }
}

type FtsRow = {
  urn: string;
  kind: string;
  plan_id: string;
  title: string;
  body: string;
};

function insertFts(tx: TransactionHandle, ftsRows: FtsRow[]): void {
  for (const row of ftsRows) {
    tx.run(INSERT_FTS_SQL, row.urn, row.kind, row.plan_id, row.title, row.body);
  }
}

function insertProofs(tx: TransactionHandle, proofRows: ProofRow[]): void {
  for (const proof of proofRows) {
    tx.run(
      INSERT_PROOF_SQL,
      proof.envelope_sha256,
      proof.task_urn,
      proof.task_code,
      proof.plan_id,
      proof.wave_id,
      proof.verify_exit_code,
      proof.parent_proof_hashes,
      proof.merkle_root,
      proof.evidence_json
    );
  }
}

function insertEpisodes(tx: TransactionHandle, episodeRows: EpisodeRow[]): void {
  for (const ep of episodeRows) {
    tx.run(
      INSERT_EPISODE_SQL,
      ep.episode_id,
      ep.kind,
      ep.summary_redacted,
      ep.failure_pattern,
      ep.owner_files,
      ep.task_urn,
      ep.plan_id,
      ep.importance_bps,
      ep.provenance_sha256,
      ep.status
    );
  }
}

function restoreLiveLeases(tx: TransactionHandle): void {
  tx.exec("DELETE FROM leases WHERE released = 0;");
  tx.exec("INSERT OR IGNORE INTO leases SELECT * FROM _live_leases;");
  tx.exec("DROP TABLE IF EXISTS _live_leases;");
}

function insertMeta(tx: TransactionHandle, bundleCount: number, nodeCount: number, edgeCount: number): void {
  const meta: Array<[string, string]> = [
    ["schema_version", BRAIN_SCHEMA_VERSION],
    ["last_reindexed_at", new Date().toISOString()],
    ["plan_count", String(bundleCount)],
    ["node_count", String(nodeCount)],
    ["edge_count", String(edgeCount)],
  ];
  for (const [key, value] of meta) {
    tx.run(
      `INSERT INTO brain_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
      key,
      value
    );
  }
}

export function writeGraphTransaction(
  store: BrainStorageDriver,
  input: WriteGraphInput
): void {
  store.transactionImmediate((tx) => {
    preserveLiveLeases(tx);
    clearTables(tx, input.planIdFilter);
    insertNodes(tx, input.nodes, input.invariantIds);
    insertEdges(tx, input.edges);
    insertFts(tx, input.ftsRows);
    insertProofs(tx, input.proofRows);
    insertEpisodes(tx, input.episodeRows);
    restoreLiveLeases(tx);
    insertMeta(tx, input.bundleCount, input.nodeCount, input.edgeCount);
  });
}