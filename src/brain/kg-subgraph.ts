/**
 * Subgraph export: compact `{ nodes, edges }` JSON for
 * `tools/agent-observatory` and `apps/desktop` interactive rendering.
 * When `centerUrn` is set, walks up to `maxHops` in BOTH edge directions
 * (cycle-safe). When only `planId` is set, exports that plan's whole slice.
 */

import type { BrainStorageDriver } from "./storage.js";
import type { SubgraphExport } from "./kg-rows.js";
import { asEdges, asRows, placeholders } from "./kg-rows.js";

function collectCenterUrns(store: BrainStorageDriver, centerUrn: string, maxHops: number): Set<string> {
  const selectedUrns = new Set<string>();
  // Cycle-safe bidirectional BFS over the edge table, bounded by maxHops.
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
  // Include directly-connected edge endpoints so edges stay resolvable.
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
  // No filter: export everything (compact payloads are node/edge rows only).
  return new Set(asRows(store.all("SELECT urn FROM nodes;")).map((r) => r.urn));
}

function fetchNodes(
  store: BrainStorageDriver,
  urnList: string[]
): SubgraphExport["nodes"] {
  return asRows(
    store.all(
      `SELECT urn, kind, code, title, plan_id, wave_id, status
       FROM nodes WHERE urn IN (${placeholders(urnList.length)});`,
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
  options: { planId?: string; centerUrn?: string; maxHops?: number } = {}
): SubgraphExport {
  const maxHops = options.maxHops ?? 2;
  let selectedUrns: Set<string>;
  if (options.centerUrn) {
    selectedUrns = collectCenterUrns(store, options.centerUrn, maxHops);
  } else if (options.planId) {
    selectedUrns = collectPlanUrns(store, options.planId);
  } else {
    selectedUrns = collectAllUrns(store);
  }
  if (selectedUrns.size === 0) return { nodes: [], edges: [] };

  const urnList = [...selectedUrns];
  return { nodes: fetchNodes(store, urnList), edges: fetchEdges(store, urnList) };
}
