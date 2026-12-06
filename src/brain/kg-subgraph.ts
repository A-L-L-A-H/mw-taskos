/**
 * Subgraph export: compact `{ nodes, edges }` JSON for
 * `tools/agent-observatory` and `apps/desktop` interactive rendering.
 * When `centerUrn` is set, walks up to `maxHops` in BOTH edge directions
 * (cycle-safe). When only `planId` is set, exports that plan's slice.
 *
 * Always applies bounded node/edge limits (default 100 nodes / 200 edges)
 * to prevent unbounded full-DB dumps over MCP or HTTP.
 */

import type { BrainStorageDriver } from "./storage.js";
import type { SubgraphExport } from "./kg-rows.js";
import { asEdges, asRows, placeholders } from "./kg-rows.js";

export const DEFAULT_SUBGRAPH_NODE_LIMIT = 100;
export const MAX_SUBGRAPH_NODE_LIMIT = 500;
export const DEFAULT_SUBGRAPH_EDGE_LIMIT = 200;
export const MAX_SUBGRAPH_EDGE_LIMIT = 1000;

export interface ExportSubgraphOptions {
  readonly planId?: string;
  readonly centerUrn?: string;
  readonly maxHops?: number;
  readonly limit?: number;
  readonly edgeLimit?: number;
  readonly kind?: string;
  readonly waveId?: string;
  readonly status?: string;
  readonly summaryOnly?: boolean;
}

export interface SubgraphSummary {
  readonly total_nodes: number;
  readonly total_edges: number;
  readonly by_kind: Readonly<Record<string, number>>;
  readonly by_status: Readonly<Record<string, number>>;
}

export interface BoundedSubgraphExport extends SubgraphExport {
  readonly total_nodes: number;
  readonly total_edges: number;
  readonly truncated: boolean;
  readonly summary?: SubgraphSummary;
}

function clampLimit(value: number | undefined, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}

function collectCenterUrns(store: BrainStorageDriver, centerUrn: string, maxHops: number): Set<string> {
  const selectedUrns = new Set<string>();
  const rows = store.all(
    `WITH RECURSIVE walk(urn, depth, path) AS (
       SELECT urn, 0, ':' || urn || ':' FROM nodes WHERE urn = ?
       UNION
       SELECT CASE WHEN e.src_urn = walk.urn THEN e.dst_urn ELSE e.src_urn END,
              walk.depth + 1,
              walk.path || CASE WHEN e.src_urn = walk.urn THEN e.dst_urn ELSE e.src_urn END || ':'
       FROM walk
       JOIN edges e ON e.src_urn = walk.urn OR e.dst_urn = walk.urn
       WHERE walk.depth < ?
         AND instr(walk.path, ':' || CASE WHEN e.src_urn = walk.urn THEN e.dst_urn ELSE e.src_urn END || ':') = 0
     )
     SELECT urn FROM walk;`,
    centerUrn,
    maxHops
  ) as unknown;
  if (Array.isArray(rows)) {
    for (const row of rows as Array<{ urn: string }>) selectedUrns.add(row.urn);
  }
  return selectedUrns;
}

function collectPlanUrns(store: BrainStorageDriver, planId: string): Set<string> {
  const selectedUrns = new Set<string>(
    asRows(store.all("SELECT urn FROM nodes WHERE plan_id = ?;", planId)).map((r) => r.urn)
  );
  if (selectedUrns.size > 0) {
    const urnList = [...selectedUrns];
    const ph = placeholders(urnList.length);
    for (const edge of asEdges(
      store.all(
        `SELECT src_urn, rel, dst_urn, metadata_json FROM edges
         WHERE src_urn IN (${ph}) OR dst_urn IN (${ph});`,
        ...urnList,
        ...urnList
      )
    )) {
      selectedUrns.add(edge.src_urn);
      selectedUrns.add(edge.dst_urn);
    }
  }
  return selectedUrns;
}

function collectAllUrns(store: BrainStorageDriver): Set<string> {
  return new Set(asRows(store.all("SELECT urn FROM nodes;")).map((r) => r.urn));
}

function fetchNodes(
  store: BrainStorageDriver,
  urnList: string[]
): SubgraphExport["nodes"] {
  if (urnList.length === 0) return [];
  return asRows(
    store.all(
      `SELECT urn, kind, code, title, plan_id, wave_id, status
       FROM nodes WHERE urn IN (${placeholders(urnList.length)})
       ORDER BY plan_id, wave_id, code, urn;`,
      ...urnList
    )
  ).map((row) => ({
    urn: row.urn,
    kind: row.kind,
    code: row.code,
    title: row.title,
    plan_id: row.plan_id,
    wave_id: row.wave_id,
    status: row.status,
  }));
}

function fetchEdges(store: BrainStorageDriver, urnList: string[]): SubgraphExport["edges"] {
  if (urnList.length === 0) return [];
  const ph = placeholders(urnList.length);
  return asEdges(
    store.all(
      `SELECT src_urn, rel, dst_urn, metadata_json FROM edges
       WHERE src_urn IN (${ph}) AND dst_urn IN (${ph})
       ORDER BY src_urn, rel, dst_urn;`,
      ...urnList,
      ...urnList
    )
  ).map((edge) => ({ src: edge.src_urn, rel: edge.rel, dst: edge.dst_urn }));
}

export function exportSubgraph(
  store: BrainStorageDriver,
  options: ExportSubgraphOptions = {}
): BoundedSubgraphExport {
  const maxHops = options.maxHops ?? 2;
  const nodeLimit = clampLimit(options.limit, DEFAULT_SUBGRAPH_NODE_LIMIT, MAX_SUBGRAPH_NODE_LIMIT);
  const edgeLimit = clampLimit(options.edgeLimit, DEFAULT_SUBGRAPH_EDGE_LIMIT, MAX_SUBGRAPH_EDGE_LIMIT);

  let selectedUrns: Set<string>;
  if (options.centerUrn) {
    selectedUrns = collectCenterUrns(store, options.centerUrn, maxHops);
  } else if (options.planId) {
    selectedUrns = collectPlanUrns(store, options.planId);
  } else {
    selectedUrns = collectAllUrns(store);
  }

  if (selectedUrns.size === 0) {
    const emptySummary: SubgraphSummary = { total_nodes: 0, total_edges: 0, by_kind: {}, by_status: {} };
    return {
      nodes: [],
      edges: [],
      total_nodes: 0,
      total_edges: 0,
      truncated: false,
      ...(options.summaryOnly ? { summary: emptySummary } : {}),
    };
  }

  let nodes = fetchNodes(store, [...selectedUrns]);
  if (options.kind) {
    nodes = nodes.filter((n) => n.kind === options.kind);
  }
  if (options.waveId) {
    nodes = nodes.filter((n) => n.wave_id === options.waveId);
  }
  if (options.status) {
    nodes = nodes.filter((n) => n.status === options.status);
  }

  const filteredUrns = nodes.map((n) => n.urn);
  const allEdges = fetchEdges(store, filteredUrns);
  const totalNodes = nodes.length;
  const totalEdges = allEdges.length;

  if (options.summaryOnly) {
    const byKind: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    for (const node of nodes) {
      byKind[node.kind || "unknown"] = (byKind[node.kind || "unknown"] ?? 0) + 1;
      byStatus[node.status || "unknown"] = (byStatus[node.status || "unknown"] ?? 0) + 1;
    }
    return {
      nodes: [],
      edges: [],
      total_nodes: totalNodes,
      total_edges: totalEdges,
      truncated: false,
      summary: {
        total_nodes: totalNodes,
        total_edges: totalEdges,
        by_kind: byKind,
        by_status: byStatus,
      },
    };
  }

  const boundedNodes = nodes.slice(0, nodeLimit);
  const boundedUrnSet = new Set(boundedNodes.map((n) => n.urn));
  const boundedEdges = allEdges
    .filter((e) => boundedUrnSet.has(e.src) && boundedUrnSet.has(e.dst))
    .slice(0, edgeLimit);
  const truncated = boundedNodes.length < totalNodes || boundedEdges.length < totalEdges;

  return {
    nodes: boundedNodes,
    edges: boundedEdges,
    total_nodes: totalNodes,
    total_edges: totalEdges,
    truncated,
  };
}
