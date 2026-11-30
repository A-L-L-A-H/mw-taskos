/**
 * Plan reindex and detail-endpoint delegation routes.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { reindexBrainFromRepo } from "../brain/reindex.js";
import { loadPlanBundle } from "../core/loader.js";
import { handleProofs, handleGraph, handleImpact, handleMemoryPitfalls } from "./detail-endpoints.js";
import { sendJson, type MutableServerState } from "./observatory-http.js";

export async function handlePlanReindex(
  planId: string,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: () => Promise<void>
): Promise<void> {
  const bundle = await loadPlanBundle(state.repoRoot, planId);
  if (!bundle) {
    sendJson(res, 404, { ok: false, error: `plan not found: ${planId}` });
    return;
  }
  const result = await reindexBrainFromRepo(state.store, state.repoRoot, { planId });
  await broadcast();
  sendJson(res, 200, { ok: true, planId, result });
}

export async function handleDetailRoute(
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<boolean> {
  const detailState = { repoRoot: state.repoRoot, store: state.store };
  if (path === "/api/proofs") {
    await handleProofs(req, res, detailState);
    return true;
  }
  if (path === "/api/graph") {
    await handleGraph(req, res, detailState);
    return true;
  }
  if (path === "/api/impact") {
    await handleImpact(req, res, detailState);
    return true;
  }
  if (path === "/api/memory/pitfalls") {
    await handleMemoryPitfalls(req, res, detailState);
    return true;
  }
  return false;
}
