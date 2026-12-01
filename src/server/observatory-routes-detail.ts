/**
 * Plan reindex and detail-endpoint delegation routes.
 */

import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { reindexBrainFromRepo } from "../brain/reindex.js";
import { scaffoldPlanBundle } from "../cli-commands-exec.js";
import { loadPlanBundle } from "../core/loader.js";
import { handleProofs, handleGraph, handleImpact, handleMemoryPitfalls } from "./detail-endpoints.js";
import { readJsonBody, sendJson, type MutableServerState } from "./observatory-http.js";

const SAFE_INIT_PLAN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export async function handlePlanInit(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: () => Promise<void>
): Promise<void> {
  const body = await readJsonBody(req);
  const rawPlanId = typeof body.planId === "string" ? body.planId.trim() : "";
  const rawTitle = typeof body.title === "string" ? body.title.trim() : "";

  if (!rawPlanId || !SAFE_INIT_PLAN_ID_RE.test(rawPlanId)) {
    sendJson(res, 400, { ok: false, error: "INVALID_PLAN_ID" });
    return;
  }
  if (!rawTitle) {
    sendJson(res, 400, { ok: false, error: "TITLE_REQUIRED" });
    return;
  }
  const title = rawTitle.slice(0, 120);
  const manifestPath = join(state.repoRoot, ".plan", rawPlanId, "manifest.json");
  if (existsSync(manifestPath)) {
    sendJson(res, 409, { ok: false, error: "PLAN_ALREADY_EXISTS", planId: rawPlanId });
    return;
  }

  const { scaffolded } = await scaffoldPlanBundle(state.repoRoot, rawPlanId, title);
  const reindex = await reindexBrainFromRepo(state.store, state.repoRoot, { planId: rawPlanId });
  await broadcast();
  sendJson(res, 201, { ok: true, planId: rawPlanId, title, scaffolded, reindex });
}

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
