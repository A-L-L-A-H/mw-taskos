/**
 * Swarm routes: snapshot, title/init, add worker, post message, monitor stalls, kill member.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  type SwarmRole,
} from "../swarm/swarm-engine.js";
import { readJsonBody, sendJson, type MutableServerState } from "./observatory-http.js";
import { cancelMagpieJob, getMagpieJobStatus } from "../swarm/magpie-jobs.js";

type Broadcast = () => Promise<void>;

export function handleSwarmJobs(url: URL, res: ServerResponse): void {
  const jobId = url.searchParams.get("jobId")?.trim() || undefined;
  const tailParam = url.searchParams.get("tail");
  const tail = Number(tailParam ?? 20);
  const effectiveTail = Number.isFinite(tail) && tail >= 1 ? tail : 20;
  const status = getMagpieJobStatus(jobId, effectiveTail);
  if (jobId && status.error_code === "JOB_NOT_FOUND") {
    sendJson(res, 404, { ok: false, error: status.error, error_code: status.error_code });
    return;
  }
  sendJson(res, 200, { ok: true, ...status });
}

export async function handleSwarmJobCancel(
  req: IncomingMessage,
  res: ServerResponse,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const jobId = typeof body.jobId === "string" ? body.jobId.trim() : typeof body.job_id === "string" ? body.job_id.trim() : "";
  if (!jobId) {
    sendJson(res, 400, { ok: false, error: "JOB_ID_REQUIRED" });
    return;
  }
  const outcome = cancelMagpieJob(jobId);
  if (!outcome.ok && outcome.error?.startsWith("Unknown job_id")) {
    sendJson(res, 404, outcome);
    return;
  }
  await broadcast();
  sendJson(res, outcome.ok ? 200 : 409, outcome);
}

export function handleSwarmSnapshot(res: ServerResponse, state: MutableServerState): void {
  sendJson(res, 200, getSwarmSnapshot(state.store));
}

export async function handleSwarmTitle(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const session = await initOrTitleSwarm(state.store, state.repoRoot, {
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : "WorkGraph Universal Swarm",
    planId: typeof body.planId === "string" ? body.planId : undefined,
    coordinatorRuntime: typeof body.coordinatorRuntime === "string" ? body.coordinatorRuntime : "observatory",
  });
  await broadcast();
  sendJson(res, 200, { ok: true, session });
}

export async function handleSwarmAdd(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    sendJson(res, 400, { ok: false, error: "NAME_REQUIRED" });
    return;
  }
  const added = await addSwarmWorker(state.store, state.repoRoot, {
    name,
    planId: typeof body.planId === "string" ? body.planId : undefined,
    taskCode: typeof body.taskCode === "string" && body.taskCode.trim() ? body.taskCode.trim() : undefined,
    role: (typeof body.role === "string" ? body.role : "worker") as SwarmRole,
    runtime: typeof body.runtime === "string" ? body.runtime : "auto",
    workspaceMode: body.workspaceMode === "worktree" ? "worktree" : "inherit",
    brief: typeof body.brief === "string" ? body.brief : undefined,
    spawn: body.spawn === true,
  });
  await broadcast();
  sendJson(res, 200, { ok: true, ...added });
}

export async function handleSwarmPost(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    sendJson(res, 400, { ok: false, error: "TEXT_REQUIRED" });
    return;
  }
  const message = postSwarmMessage(state.store, state.repoRoot, {
    agent: typeof body.agent === "string" && body.agent.trim() ? body.agent.trim() : "owner",
    text,
    taskCode: typeof body.taskCode === "string" ? body.taskCode : undefined,
  });
  await broadcast();
  sendJson(res, 200, { ok: true, message });
}

export async function handleSwarmMonitor(
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const report = monitorSwarmStalls(state.store, state.repoRoot);
  await broadcast();
  sendJson(res, 200, { ok: true, ...report });
}

export async function handleSwarmKill(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    sendJson(res, 400, { ok: false, error: "NAME_REQUIRED" });
    return;
  }
  const resKill = await killSwarmMember(state.store, state.repoRoot, { name });
  await broadcast();
  sendJson(res, 200, { ok: true, ...resKill });
}
