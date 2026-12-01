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

export async function handleAiAnalyze(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const body = await readJsonBody(req);
  const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
  const result = await analyzeWorkspaceWithAi(snap, {
    mode: (typeof body.mode === "string" ? body.mode : "ask") as AnalysisMode,
    prompt: typeof body.prompt === "string" ? body.prompt : undefined,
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
  const record = recordAgentHeartbeat(state.store, {
    agentRuntime: String(body.agentRuntime ?? body.agent_runtime ?? "universal-agent"),
    sessionId: String(body.sessionId ?? body.session_id ?? `hb-${Date.now()}`),
    taskUrn: typeof body.taskUrn === "string" ? body.taskUrn : typeof body.task_urn === "string" ? body.task_urn : "",
    status: typeof body.status === "string" ? body.status : "working",
    note: typeof body.note === "string" ? body.note : "",
    modelTier: typeof body.modelTier === "string" ? body.modelTier : "fast",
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
