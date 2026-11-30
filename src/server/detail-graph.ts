/**
 * GET /api/graph and GET /api/impact — read-only knowledge-graph detail endpoints.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { buildWorkGraphDag } from "../core/dag.js";
import { queryBlastRadiusImpact, exportSubgraph } from "../brain/knowledge-graph.js";
import { discoverPlans } from "../core/loader.js";
import { clampInt, parseQueryParams, sendJson, type MutableServerState } from "./detail-shared.js";

interface DagSummary {
  readonly cycles: string[][];
  readonly criticalPathIds: string[];
}

async function readDagSummary(repoRoot: string, planId: string): Promise<DagSummary> {
  const bundles = await discoverPlans(repoRoot);
  const bundle = bundles.find((b) => b.manifest.plan_id === planId);
  if (!bundle) return { cycles: [], criticalPathIds: [] };
  const allTasks = bundle.waves.flatMap((w) => w.tasks);
  const dagResult = buildWorkGraphDag(allTasks);
  return {
    cycles: dagResult.cycles.map((c) => [...c]),
    criticalPathIds: [...dagResult.criticalPathIds],
  };
}

/**
 * GET /api/graph?plan_id=&center_urn=&max_hops=
 * Returns a subgraph for the workspace atlas or graph overlay.
 * Read-only — uses exportSubgraph from brain/knowledge-graph.ts.
 */
export async function handleGraph(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const planId = params.plan_id;
  const centerUrn = params.center_urn;
  const maxHops = clampInt(params.max_hops, 2, 1, 5);

  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }

  const subgraph = exportSubgraph(state.store, { planId, centerUrn, maxHops });
  const { cycles, criticalPathIds } = await readDagSummary(state.repoRoot, planId);

  sendJson(res, 200, {
    planId,
    centerUrn: centerUrn ?? null,
    maxHops,
    nodes: subgraph.nodes,
    edges: subgraph.edges,
    cycles,
    criticalPathIds,
  });
}

function isBareTaskCode(target: string): boolean {
  return (
    !target.startsWith("urn:") &&
    !target.startsWith("file:") &&
    !target.startsWith("glob:") &&
    !target.includes(".")
  );
}

function resolveImpactTarget(state: MutableServerState, target: string): string {
  if (!isBareTaskCode(target)) return target;
  const nodeRow = state.store.get(
    "SELECT urn FROM nodes WHERE code = ? AND plan_id IN (SELECT plan_id FROM nodes WHERE code = ?);",
    target,
    target
  ) as { urn?: string } | undefined;
  return nodeRow?.urn ?? target;
}

/**
 * GET /api/impact?target=&max_depth=
 * Returns blast radius impact analysis for a target task or file.
 * Read-only — uses queryBlastRadiusImpact from brain/knowledge-graph.ts.
 */
export async function handleImpact(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const target = params.target;
  const maxDepth = clampInt(params.max_depth, 3, 1, 5);

  if (!target) {
    sendJson(res, 400, { ok: false, error: "target is required (task code, urn, or file path)" });
    return;
  }

  const resolvedTarget = resolveImpactTarget(state, target);
  const impact = queryBlastRadiusImpact(state.store, resolvedTarget, maxDepth);

  sendJson(res, 200, {
    planId: impact.impactedTasks[0]?.plan_id ?? null,
    target,
    resolvedTarget: resolvedTarget !== target ? resolvedTarget : null,
    maxDepth,
    upstream: impact.impactedTasks.filter((t) => t.depth === 0).map((t) => t.code),
    downstream: impact.impactedTasks
      .filter((t) => t.depth > 0)
      .map((t) => ({ code: t.code, depth: t.depth, status: t.status })),
    totalAffected: impact.impactedTasks.length,
    criticalPathNodes: impact.criticalPathNodes.map((t) => t.code),
    linkedAdrs: impact.linkedAdrs,
    linkedWaves: impact.linkedWaves,
    docRegenerationFlags: impact.docRegenerationFlags,
    failureEpisodes: impact.failureEpisodes,
  });
}
