/**
 * Core Observatory routes: health, capabilities, snapshot, artifacts, reconciliation, SSE stream.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { reconcilePlan } from "../reconciliation/index.js";
import { collectObservatorySnapshot } from "./discovery.js";
import { sendJson, type MutableServerState } from "./observatory-http.js";

export const CAPABILITY_ENDPOINTS: readonly string[] = [
  "/healthz",
  "/api/snapshot",
  "/api/artifacts",
  "/api/stream",
  "/api/heartbeat",
  "/api/leases/reap",
  "/api/registry",
  "/api/reconciliation",
  "/api/ai/status",
  "/api/ai/analyze",
  "/api/proofs",
  "/api/graph",
  "/api/impact",
  "/api/memory/pitfalls",
  "/api/swarm/*",
  "/api/registry/scan",
  "/api/registry/select",
  "/api/plans/:id/reindex",
];

export const CAPABILITIES: readonly string[] = [
  "workgraph-dag",
  "universal-swarm",
  "workspace-registry-scan",
  "workspace-registry-select",
  "plan-reindex",
  "auto-discovery-radar",
  "sse-stream",
  "agent-heartbeat",
  "workspace-registry",
  "reconciliation-reader",
  "local-ai-gateway",
  "mcp-stdio",
  "proof-chain",
  "graph-export",
  "blast-radius",
  "memory-pitfalls",
];

export function handleHealth(res: ServerResponse, state: MutableServerState): void {
  sendJson(res, 200, {
    ok: true,
    service: "plan-taskos-observatory",
    version: "1.0.0-rc.1",
    repoRoot: state.repoRoot,
  });
}

export function handleCapabilities(res: ServerResponse): void {
  sendJson(res, 200, {
    service: "mw-taskos",
    protocol: "1.1",
    endpoints: CAPABILITY_ENDPOINTS,
    capabilities: CAPABILITIES,
  });
}

export async function handleSnapshot(res: ServerResponse, state: MutableServerState): Promise<void> {
  sendJson(res, 200, await collectObservatorySnapshot(state.store, state.repoRoot));
}

export async function handleArtifacts(
  url: URL,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const snapshot = await collectObservatorySnapshot(state.store, state.repoRoot);
  const planId = url.searchParams.get("plan_id");
  const taskCode = url.searchParams.get("task_code");
  const artifacts = snapshot.artifacts.filter((artifact) =>
    (!planId || artifact.planId === planId) && (!taskCode || artifact.taskCode === taskCode)
  );
  sendJson(res, 200, { repoRoot: state.repoRoot, artifacts });
}

export async function handleReconciliation(
  url: URL,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const planId = url.searchParams.get("plan_id");
  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }
  const targetParam = url.searchParams.get("targets");
  const targets = targetParam
    ? targetParam.split(",").map((value) => value.trim()).filter(Boolean)
    : undefined;
  sendJson(res, 200, await reconcilePlan(state.repoRoot, planId, { targets }));
}

export async function handleStream(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  sseClients: Set<ServerResponse>
): Promise<void> {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const cleanup = () => {
    sseClients.delete(res);
  };
  sseClients.add(res);
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
  const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
  if (res.writableEnded || res.destroyed) {
    cleanup();
    return;
  }
  try {
    res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
  } catch {
    cleanup();
  }
}
