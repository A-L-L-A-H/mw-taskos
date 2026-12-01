/**
 * Agent routes: heartbeat recording, lease reaping, AI status/analysis.
 */

import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { recordAgentHeartbeat } from "../cli-ops.js";
import { reapExpiredLeases } from "../runner/lease-manager.js";
import { syncEcosystemSkillsAndSteering } from "../swarm/agent-ecosystem.js";
import { collectObservatorySnapshot } from "./discovery.js";
import { analyzeWorkspaceWithAi, probeAiProvider, type AnalysisMode } from "./ai-advisor.js";
import { readJsonBody, sendJson, type MutableServerState } from "./observatory-http.js";

export async function handleAiStatus(res: ServerResponse): Promise<void> {
  sendJson(res, 200, await probeAiProvider());
}

const VALID_ANALYSIS_MODES = new Set<AnalysisMode>(["ask", "diagnose", "dispatch", "health"]);
const VALID_HEARTBEAT_STATUSES = new Set(["working", "active", "idle", "waiting", "blocked", "done"]);

export async function handleAiAnalyze(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const body = await readJsonBody(req);
  const rawMode = body.mode === undefined ? "ask" : body.mode;
  if (typeof rawMode !== "string" || !VALID_ANALYSIS_MODES.has(rawMode as AnalysisMode)) {
    sendJson(res, 400, { ok: false, error: "INVALID_ANALYSIS_MODE" });
    return;
  }
  const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
  const result = await analyzeWorkspaceWithAi(snap, {
    mode: rawMode as AnalysisMode,
    prompt: typeof body.prompt === "string" ? body.prompt.slice(0, 4000) : undefined,
    planId: typeof body.planId === "string" ? body.planId : undefined,
  });
  sendJson(res, 200, result);
}

export async function handleHeartbeat(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: () => Promise<void>
): Promise<void> {
  const body = await readJsonBody(req);
  const rawStatus = body.status === undefined ? "working" : body.status;
  if (typeof rawStatus !== "string" || !VALID_HEARTBEAT_STATUSES.has(rawStatus)) {
    sendJson(res, 400, { ok: false, error: "INVALID_HEARTBEAT_STATUS" });
    return;
  }
  const runtimeRaw = body.agentRuntime ?? body.agent_runtime ?? "universal-agent";
  const sessionRaw = body.sessionId ?? body.session_id ?? `hb-${Date.now()}`;
  const record = recordAgentHeartbeat(state.store, {
    agentRuntime: String(runtimeRaw).trim().slice(0, 80) || "universal-agent",
    sessionId: String(sessionRaw).trim().slice(0, 120) || `hb-${Date.now()}`,
    taskUrn: typeof body.taskUrn === "string" ? body.taskUrn.slice(0, 200) : typeof body.task_urn === "string" ? body.task_urn.slice(0, 200) : "",
    status: rawStatus,
    note: typeof body.note === "string" ? body.note.slice(0, 500) : "",
    modelTier: typeof body.modelTier === "string" ? body.modelTier.slice(0, 40) : "fast",
  });
  await broadcast();
  sendJson(res, 200, { ok: true, heartbeat: record });
}

export async function handleLeasesReap(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: () => Promise<void>
): Promise<void> {
  const body = await readJsonBody(req);
  let reaped = await reapExpiredLeases(state.store);
  if (body.force === true && typeof body.taskUrn === "string" && body.taskUrn) {
    state.store.transactionImmediate((tx) => {
      reaped += tx.run("UPDATE leases SET released = 1 WHERE task_urn = ? AND released = 0;", body.taskUrn).changes;
    });
  }
  await broadcast();
  sendJson(res, 200, { ok: true, reaped });
}

function findSkillSource(repoRoot: string): string | null {
  for (const dir of [
    resolve(repoRoot, "skill"),
    resolve(repoRoot, "mw-taskos", "skill"),
    resolve(process.cwd(), "skill"),
  ]) {
    if (existsSync(join(dir, "SKILL.md"))) return dir;
  }
  return null;
}

export async function handleAgentsSync(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: () => Promise<void>
): Promise<void> {
  await readJsonBody(req);
  const skillSource = findSkillSource(state.repoRoot);
  const result = await syncEcosystemSkillsAndSteering({
    skillSource,
    mcpServerSpec: {
      command: "plan-taskos",
      args: ["mcp", "--allow-write", "--repo", state.repoRoot],
    },
    dryRun: false,
  });
  await broadcast();
  sendJson(res, 200, {
    ok: true,
    synced: result.synced,
    syncedCount: result.targets.length + result.steeringTargets.length + result.mcpTargets.length,
    targets: result.targets,
    steeringTargets: result.steeringTargets,
    mcpTargets: result.mcpTargets,
  });
}
