/**
 * Swarm routes: snapshot, title/init, add worker, post message, monitor stalls, kill member.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { episodeKey } from "../brain/em-types.js";
import { redactSensitiveText, sha256Hex } from "../core/redaction.js";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  switchSwarmModel,
  type SwarmMemberRow,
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

const ALLOWED_KILL_KEYS = new Set(["name", "memberName"]);

export async function handleSwarmKill(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const unexpectedKeys = Object.keys(body).filter((key) => !ALLOWED_KILL_KEYS.has(key));
  if (unexpectedKeys.length > 0) {
    sendJson(res, 400, { ok: false, error: "FORBIDDEN_BODY_FIELDS", fields: unexpectedKeys });
    return;
  }
  const rawName = typeof body.memberName === "string" ? body.memberName : typeof body.name === "string" ? body.name : "";
  const name = rawName.trim();
  if (!name) {
    sendJson(res, 400, { ok: false, error: "NAME_REQUIRED" });
    return;
  }
  const resKill = await killSwarmMember(state.store, state.repoRoot, { name });
  await broadcast();
  sendJson(res, 200, { ok: true, ...resKill });
}

export type EscalationTier = "fast" | "standard" | "deep" | "human";

const TIER_LADDER: readonly EscalationTier[] = ["fast", "standard", "deep", "human"];

function parseTierAlias(raw: string | undefined): EscalationTier | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "fast" || v === "flash" || v === "cheap" || v === "mini") return "fast";
  if (v === "standard" || v === "pro" || v === "sonnet" || v === "medium") return "standard";
  if (v === "deep" || v === "opus" || v === "heavy" || v === "xhigh") return "deep";
  if (v === "human" || v === "blocked") return "human";
  return null;
}

/**
 * Step model tier strictly upward along `fast -> standard -> deep -> human`.
 */
export function stepModelTier(
  currentTier?: string,
  explicitTargetTier?: string
): { previousTier: EscalationTier; nextTier: EscalationTier; blockedToHuman: boolean } {
  const previousTier = parseTierAlias(currentTier) ?? "fast";
  if (explicitTargetTier !== undefined) {
    const parsedTarget = parseTierAlias(explicitTargetTier);
    if (!parsedTarget) {
      throw new Error(`INVALID_MODEL_TIER: ${explicitTargetTier}`);
    }
    return {
      previousTier,
      nextTier: parsedTarget,
      blockedToHuman: parsedTarget === "human",
    };
  }
  const idx = TIER_LADDER.indexOf(previousTier);
  const nextTier = TIER_LADDER[Math.min(idx + 1, TIER_LADDER.length - 1)] ?? "human";
  return {
    previousTier,
    nextTier,
    blockedToHuman: nextTier === "human",
  };
}

function parseMetaJson(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function handleSwarmEscalate(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast
): Promise<void> {
  const body = await readJsonBody(req);
  const rawName =
    typeof body.memberName === "string"
      ? body.memberName
      : typeof body.member_name === "string"
        ? body.member_name
        : typeof body.name === "string"
          ? body.name
          : "";
  const memberName = rawName.trim();
  const rawTaskUrn =
    typeof body.taskUrn === "string"
      ? body.taskUrn
      : typeof body.task_urn === "string"
        ? body.task_urn
        : "";
  const taskUrnInput = rawTaskUrn.trim();
  const rawTaskCode =
    typeof body.taskCode === "string"
      ? body.taskCode
      : typeof body.task_code === "string"
        ? body.task_code
        : "";
  const taskCodeInput = rawTaskCode.trim();

  if (!memberName && !taskUrnInput && !taskCodeInput) {
    sendJson(res, 400, { ok: false, error: "TARGET_REQUIRED" });
    return;
  }

  const rawTargetTier =
    typeof body.targetTier === "string"
      ? body.targetTier
      : typeof body.target_tier === "string"
        ? body.target_tier
        : typeof body.nextModelTier === "string"
          ? body.nextModelTier
          : typeof body.next_model_tier === "string"
            ? body.next_model_tier
            : undefined;
  const rawCurrentTier =
    typeof body.currentTier === "string"
      ? body.currentTier
      : typeof body.current_tier === "string"
        ? body.current_tier
        : undefined;
  const explicitModel = typeof body.model === "string" ? body.model.trim().slice(0, 120) : "";
  const reason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : "quality_or_verify_failure";
  const swarmIdOverride =
    typeof body.swarmId === "string"
      ? body.swarmId.trim()
      : typeof body.swarm_id === "string"
        ? body.swarm_id.trim()
        : undefined;

  let member: SwarmMemberRow | undefined;
  if (memberName) {
    member = state.store.get("SELECT * FROM swarm_members WHERE name = ?;", memberName) as
      | SwarmMemberRow
      | undefined;
    if (!member && !taskUrnInput && !taskCodeInput) {
      sendJson(res, 404, { ok: false, error: "MEMBER_NOT_FOUND", name: memberName });
      return;
    }
  } else if (taskUrnInput) {
    member = state.store.get(
      "SELECT * FROM swarm_members WHERE task_urn = ? AND state != 'killed' ORDER BY last_active_at DESC LIMIT 1;",
      taskUrnInput
    ) as SwarmMemberRow | undefined;
  } else if (taskCodeInput) {
    member = state.store.get(
      "SELECT * FROM swarm_members WHERE task_code = ? AND state != 'killed' ORDER BY last_active_at DESC LIMIT 1;",
      taskCodeInput
    ) as SwarmMemberRow | undefined;
  }

  if (member && member.state === "killed") {
    sendJson(res, 409, { ok: false, error: "MEMBER_KILLED", name: member.name });
    return;
  }

  const effectiveTaskUrn = taskUrnInput || member?.task_urn || "";
  const effectiveTaskCode = taskCodeInput || member?.task_code || "";
  const activeLease = effectiveTaskUrn
    ? (state.store.get(
        "SELECT model_tier FROM leases WHERE task_urn = ? AND released = 0 ORDER BY acquired_at DESC LIMIT 1;",
        effectiveTaskUrn
      ) as { model_tier?: string } | undefined)
    : undefined;

  let step: { previousTier: EscalationTier; nextTier: EscalationTier; blockedToHuman: boolean };
  try {
    step = stepModelTier(
      rawCurrentTier ?? member?.model_tier ?? activeLease?.model_tier ?? "fast",
      rawTargetTier
    );
  } catch {
    sendJson(res, 400, { ok: false, error: "INVALID_MODEL_TIER", targetTier: rawTargetTier });
    return;
  }

  const targetModel = explicitModel || (step.blockedToHuman ? "human" : `tier:${step.nextTier}`);
  const escalatedAt = new Date().toISOString();
  const swarmId = swarmIdOverride || member?.swarm_id;
  let updatedMember: SwarmMemberRow | undefined = member;

  if (member) {
    if (step.blockedToHuman) {
      const meta = parseMetaJson(member.meta_json);
      meta.escalatedToHuman = true;
      meta.escalationReason = reason;
      meta.escalatedAt = escalatedAt;
      state.store.transactionImmediate((tx) => {
        tx.run(
          "UPDATE swarm_members SET model = ?, model_tier = 'human', state = 'waiting', last_active_at = ?, meta_json = ? WHERE name = ?;",
          targetModel,
          escalatedAt,
          JSON.stringify(meta),
          member.name
        );
      });
      updatedMember = state.store.get("SELECT * FROM swarm_members WHERE name = ?;", member.name) as
        | SwarmMemberRow
        | undefined;
      postSwarmMessage(state.store, state.repoRoot, {
        swarmId,
        agent: "coordinator",
        kind: "system",
        taskCode: effectiveTaskCode || undefined,
        text: `@${member.name} [escalation] blocked to human (${step.previousTier}->human): ${reason}`,
      });
    } else {
      updatedMember = switchSwarmModel(state.store, state.repoRoot, {
        name: member.name,
        model: targetModel,
        reason: `escalated ${step.previousTier}->${step.nextTier}: ${reason}`,
        swarmId,
      });
      const meta = parseMetaJson(updatedMember.meta_json);
      meta.lastEscalatedAt = escalatedAt;
      meta.lastEscalationReason = reason;
      state.store.transactionImmediate((tx) => {
        tx.run(
          "UPDATE swarm_members SET model_tier = ?, meta_json = ? WHERE name = ?;",
          step.nextTier,
          JSON.stringify(meta),
          member.name
        );
      });
      updatedMember = state.store.get("SELECT * FROM swarm_members WHERE name = ?;", member.name) as
        | SwarmMemberRow
        | undefined;
    }
  } else {
    postSwarmMessage(state.store, state.repoRoot, {
      swarmId,
      agent: "coordinator",
      kind: "system",
      taskCode: effectiveTaskCode || undefined,
      text: `[escalation] ${effectiveTaskUrn || effectiveTaskCode} ${step.previousTier}->${step.nextTier}: ${reason}`,
    });
  }

  // Update active lease tier & record an episodic escalation log atomically.
  state.store.transactionImmediate((tx) => {
    if (effectiveTaskUrn) {
      tx.run(
        "UPDATE leases SET model_tier = ?, renewed_at = ? WHERE task_urn = ? AND released = 0;",
        step.nextTier,
        escalatedAt,
        effectiveTaskUrn
      );
    }
    try {
      const targetLabel = member?.name || effectiveTaskUrn || effectiveTaskCode;
      const summary = redactSensitiveText(
        `Swarm escalation for ${targetLabel}: ${step.previousTier} -> ${step.nextTier} ` +
          `[model=${targetModel}, blockedToHuman=${step.blockedToHuman}, reason=${reason}]`
      ).text;
      const pattern = step.blockedToHuman ? "escalated_human" : "model_tier_escalation";
      const provenanceSha = sha256Hex(
        JSON.stringify({ target: targetLabel, from: step.previousTier, to: step.nextTier, at: escalatedAt })
      );
      const episodeId = episodeKey(`${provenanceSha}|${targetLabel}|escalate`);
      tx.run(
        `INSERT OR REPLACE INTO episodic_memory
         (episode_id, kind, summary_redacted, failure_pattern, owner_files, task_urn,
          plan_id, importance_bps, access_count, last_accessed_at, status, reversible,
          provenance_sha256, recorded_at)
         VALUES (?, 'failure', ?, ?, '[]', ?, '', ?, 0, NULL, 'active', 1, ?, ?);`,
        episodeId,
        summary,
        pattern,
        effectiveTaskUrn,
        step.blockedToHuman ? 8500 : 6500,
        provenanceSha,
        escalatedAt
      );
    } catch {
      // Escalation logging into episodic_memory is best-effort.
    }
  });

  await broadcast();
  sendJson(res, 200, {
    ok: true,
    previousTier: step.previousTier,
    nextTier: step.nextTier,
    blockedToHuman: step.blockedToHuman,
    model: targetModel,
    reason,
    escalatedAt,
    ...(effectiveTaskUrn ? { taskUrn: effectiveTaskUrn } : {}),
    ...(effectiveTaskCode ? { taskCode: effectiveTaskCode } : {}),
    ...(updatedMember ? { member: updatedMember } : {}),
  });
}
