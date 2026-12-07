/**
 * Server-side snapshot delta.
 *
 * The observatory already pushes a full snapshot periodically. That frame is
 * the reconciliation baseline, not the change signal: it tells the client what
 * the world looks like, never what moved. This module extracts typed change
 * frames (`task.update`, `agent.delta`, `swarm.delta`, `lease.delta`,
 * `escalation.delta`) so the client can patch live state incrementally.
 */

import type { ActiveLease } from "../runner/lease-manager.js";
import type { AgentEcosystemEntry } from "../swarm/agent-ecosystem.js";
import type {
  AgentSessionTelemetry,
  DetectedProcessAgent,
  ObservatorySnapshot,
} from "./discovery-types.js";
import type {
  SwarmMemberRow,
  SwarmMessageRow,
  SwarmSessionRow,
  SwarmThreadRow,
} from "../swarm/swarm-engine.js";

export interface TaskUpdate {
  readonly code: string;
  readonly planId: string;
  readonly status: string;
  readonly attempts: number;
  readonly ready: boolean;
}

export interface TaskUpdateFrame {
  readonly event: "task.update";
  readonly generatedAt: string;
  readonly tasks: readonly TaskUpdate[];
}

export interface AgentDeltaFrame {
  readonly event: "agent.delta";
  readonly generatedAt: string;
  readonly upsertedSessions: readonly AgentSessionTelemetry[];
  readonly removedSessionIds: readonly string[];
  readonly ecosystem?: readonly AgentEcosystemEntry[];
  readonly detectedAgents?: readonly DetectedProcessAgent[];
}

export interface SwarmDeltaFrame {
  readonly event: "swarm.delta";
  readonly generatedAt: string;
  readonly sessionChanged?: SwarmSessionRow | null;
  readonly upsertedMembers: readonly SwarmMemberRow[];
  readonly removedMemberNames: readonly string[];
  readonly newMessages: readonly SwarmMessageRow[];
  readonly threads?: readonly SwarmThreadRow[];
  readonly head: number;
  readonly stalledMembers: readonly string[];
}

export interface LeaseDeltaFrame {
  readonly event: "lease.delta";
  readonly generatedAt: string;
  readonly upserted: readonly ActiveLease[];
  readonly removed: readonly { readonly taskUrn: string; readonly sessionId: string }[];
  readonly activeLeases: number;
  readonly staleLeases: number;
}

export interface EscalationItem {
  readonly id: string;
  readonly kind: "member_blocked" | "member_stalled" | "model_escalation" | "episode_escalation";
  readonly target: string;
  readonly taskCode?: string;
  readonly taskUrn?: string;
  readonly severity: "warn" | "critical";
  readonly summary: string;
  readonly at: string;
}

export interface EscalationDeltaFrame {
  readonly event: "escalation.delta";
  readonly generatedAt: string;
  readonly added: readonly EscalationItem[];
  readonly resolvedIds: readonly string[];
  readonly activeCount: number;
  readonly escalations: readonly EscalationItem[];
}

export type ObservatoryDeltaFrame =
  | TaskUpdateFrame
  | AgentDeltaFrame
  | SwarmDeltaFrame
  | LeaseDeltaFrame
  | EscalationDeltaFrame;

interface TaskFingerprint {
  readonly status: string;
  readonly attempts: number;
  readonly ready: boolean;
  readonly deliveryStage: string;
}

function taskKey(planId: string, code: string): string {
  return `${planId}:${code}`;
}

function indexTasks(snapshot: ObservatorySnapshot): Map<string, TaskFingerprint> {
  const index = new Map<string, TaskFingerprint>();
  for (const plan of snapshot.plans) {
    for (const task of plan.tasks) {
      index.set(taskKey(plan.planId, task.code), {
        status: task.status,
        attempts: task.attempts,
        ready: task.ready,
        deliveryStage: task.deliveryStage,
      });
    }
  }
  return index;
}

function sameFingerprint(left: TaskFingerprint, right: TaskFingerprint): boolean {
  return (
    left.status === right.status &&
    left.attempts === right.attempts &&
    left.ready === right.ready &&
    left.deliveryStage === right.deliveryStage
  );
}

export function buildDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): TaskUpdateFrame | null {
  if (previous === null) return null;

  const before = indexTasks(previous);
  const updates: TaskUpdate[] = [];

  for (const plan of next.plans) {
    for (const task of plan.tasks) {
      const previousTask = before.get(taskKey(plan.planId, task.code));
      const current: TaskFingerprint = {
        status: task.status,
        attempts: task.attempts,
        ready: task.ready,
        deliveryStage: task.deliveryStage,
      };
      if (previousTask === undefined || !sameFingerprint(previousTask, current)) {
        updates.push({
          code: task.code,
          planId: task.planId,
          status: task.status,
          attempts: task.attempts,
          ready: task.ready,
        });
      }
    }
  }

  if (updates.length === 0) return null;

  return {
    event: "task.update",
    generatedAt: next.generatedAt,
    tasks: updates,
  };
}

function sessionFingerprint(session: AgentSessionTelemetry): string {
  return JSON.stringify([
    session.status,
    session.model ?? "",
    session.projectName ?? "",
    session.taskCode ?? "",
    session.pid ?? 0,
    session.processCount ?? 0,
    session.lastSeenAt,
  ]);
}

function ecosystemFingerprint(entries: readonly AgentEcosystemEntry[]): string {
  return JSON.stringify(
    entries.map((e) => [
      e.id,
      e.installed,
      e.running,
      e.processCount,
      e.skillSynced,
      e.steeringSynced,
      e.mcpConfigured,
      e.activeModel ?? "",
      e.activeProjects ?? [],
    ])
  );
}

function detectedFingerprint(agents: readonly DetectedProcessAgent[]): string {
  return JSON.stringify(agents.map((a) => [a.id, a.processCount]));
}

export function buildAgentDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): AgentDeltaFrame | null {
  if (previous === null) return null;

  const prevSessions = previous.agentSessions ?? [];
  const nextSessions = next.agentSessions ?? [];
  const prevById = new Map(prevSessions.map((s) => [s.id, s]));
  const nextById = new Map(nextSessions.map((s) => [s.id, s]));

  const upsertedSessions: AgentSessionTelemetry[] = [];
  for (const s of nextSessions) {
    const old = prevById.get(s.id);
    if (!old || sessionFingerprint(old) !== sessionFingerprint(s)) {
      upsertedSessions.push(s);
    }
  }

  const removedSessionIds: string[] = [];
  for (const old of prevSessions) {
    if (!nextById.has(old.id)) {
      removedSessionIds.push(old.id);
    }
  }

  const ecoChanged =
    ecosystemFingerprint(previous.agentEcosystem) !== ecosystemFingerprint(next.agentEcosystem);
  const detectedChanged =
    detectedFingerprint(previous.detectedAgents) !== detectedFingerprint(next.detectedAgents);

  if (
    upsertedSessions.length === 0 &&
    removedSessionIds.length === 0 &&
    !ecoChanged &&
    !detectedChanged
  ) {
    return null;
  }

  return {
    event: "agent.delta",
    generatedAt: next.generatedAt,
    upsertedSessions,
    removedSessionIds,
    ...(ecoChanged ? { ecosystem: next.agentEcosystem } : {}),
    ...(detectedChanged ? { detectedAgents: next.detectedAgents } : {}),
  };
}

function memberFingerprint(member: SwarmMemberRow): string {
  return JSON.stringify([
    member.state,
    member.role,
    member.runtime,
    member.model,
    member.model_tier,
    member.task_code,
    member.task_urn,
    member.pid ?? 0,
    member.last_read_seq,
    member.last_post_seq,
    member.last_active_at,
    member.meta_json,
    member.parent_member ?? "",
    member.depth ?? 0,
    member.job_id ?? "",
    member.last_heartbeat_at ?? "",
    member.crash_reason ?? "",
  ]);
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function buildSwarmDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): SwarmDeltaFrame | null {
  if (previous === null) return null;

  const prevSwarm = previous.swarm;
  const nextSwarm = next.swarm;

  const prevSessionStr = JSON.stringify(prevSwarm.session ?? null);
  const nextSessionStr = JSON.stringify(nextSwarm.session ?? null);
  const sessionDiffers = prevSessionStr !== nextSessionStr;

  const prevMembers = new Map(prevSwarm.members.map((m) => [m.name, m]));
  const nextMembers = new Map(nextSwarm.members.map((m) => [m.name, m]));

  const upsertedMembers: SwarmMemberRow[] = [];
  for (const member of nextSwarm.members) {
    const old = prevMembers.get(member.name);
    if (!old || memberFingerprint(old) !== memberFingerprint(member)) {
      upsertedMembers.push(member);
    }
  }

  const removedMemberNames: string[] = [];
  for (const old of prevSwarm.members) {
    if (!nextMembers.has(old.name)) {
      removedMemberNames.push(old.name);
    }
  }

  const prevMsgSeqs = new Set(prevSwarm.messages.map((m) => m.seq));
  const newMessages = nextSwarm.messages.filter((m) => m.seq > prevSwarm.head || !prevMsgSeqs.has(m.seq));
  const threadsDiffers = JSON.stringify(prevSwarm.threads) !== JSON.stringify(nextSwarm.threads);
  const stalledDiffers = !stringArraysEqual(prevSwarm.stalledMembers, nextSwarm.stalledMembers);
  const headDiffers = prevSwarm.head !== nextSwarm.head;

  if (
    !sessionDiffers &&
    upsertedMembers.length === 0 &&
    removedMemberNames.length === 0 &&
    newMessages.length === 0 &&
    !threadsDiffers &&
    !stalledDiffers &&
    !headDiffers
  ) {
    return null;
  }

  return {
    event: "swarm.delta",
    generatedAt: next.generatedAt,
    ...(sessionDiffers ? { sessionChanged: nextSwarm.session } : {}),
    upsertedMembers,
    removedMemberNames,
    newMessages,
    ...(threadsDiffers ? { threads: nextSwarm.threads } : {}),
    head: nextSwarm.head,
    stalledMembers: nextSwarm.stalledMembers,
  };
}

function leaseKey(lease: ActiveLease): string {
  return `${lease.taskUrn}::${lease.sessionId}`;
}

function leaseFingerprint(lease: ActiveLease): string {
  return JSON.stringify([
    lease.agentRuntime,
    lease.modelTier,
    lease.acquiredAt,
    lease.expiresAt,
    lease.renewedAt,
  ]);
}

export function buildLeaseDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): LeaseDeltaFrame | null {
  if (previous === null) return null;

  const prevByKey = new Map(previous.leases.map((l) => [leaseKey(l), l]));
  const nextByKey = new Map(next.leases.map((l) => [leaseKey(l), l]));

  const upserted: ActiveLease[] = [];
  for (const lease of next.leases) {
    const old = prevByKey.get(leaseKey(lease));
    if (!old || leaseFingerprint(old) !== leaseFingerprint(lease)) {
      upserted.push(lease);
    }
  }

  const removed: { taskUrn: string; sessionId: string }[] = [];
  for (const old of previous.leases) {
    if (!nextByKey.has(leaseKey(old))) {
      removed.push({ taskUrn: old.taskUrn, sessionId: old.sessionId });
    }
  }

  const activeChanged = previous.health.activeLeases !== next.health.activeLeases;
  const staleChanged = previous.health.staleLeases !== next.health.staleLeases;

  if (upserted.length === 0 && removed.length === 0 && !activeChanged && !staleChanged) {
    return null;
  }

  return {
    event: "lease.delta",
    generatedAt: next.generatedAt,
    upserted,
    removed,
    activeLeases: next.health.activeLeases,
    staleLeases: next.health.staleLeases,
  };
}

function safeParseMeta(metaJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(metaJson || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function extractEscalations(snapshot: ObservatorySnapshot): EscalationItem[] {
  const items: EscalationItem[] = [];
  const seenIds = new Set<string>();
  const addItem = (item: EscalationItem) => {
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    items.push(item);
  };

  for (const memberName of snapshot.swarm.stalledMembers) {
    const member = snapshot.swarm.members.find((m) => m.name === memberName);
    addItem({
      id: `stall:${memberName}`,
      kind: "member_stalled",
      target: memberName,
      taskCode: member?.task_code || undefined,
      taskUrn: member?.task_urn || undefined,
      severity: "warn",
      summary: `Swarm member @${memberName} is stalled${member?.task_code ? ` on ${member.task_code}` : ""}`,
      at: member?.last_active_at ?? snapshot.generatedAt,
    });
  }

  for (const member of snapshot.swarm.members) {
    if (member.state === "killed") continue;
    const meta = safeParseMeta(member.meta_json);
    if (member.model_tier === "human" || meta.escalatedToHuman === true || member.state === "errored") {
      const reason = typeof meta.escalationReason === "string"
        ? meta.escalationReason
        : member.crash_reason || `state=${member.state} tier=${member.model_tier}`;
      addItem({
        id: `member:${member.name}`,
        kind: "member_blocked",
        target: member.name,
        taskCode: member.task_code || undefined,
        taskUrn: member.task_urn || undefined,
        severity: "critical",
        summary: `@${member.name} requires attention (${reason})`,
        at: (typeof meta.escalatedAt === "string" ? meta.escalatedAt : member.last_active_at) || snapshot.generatedAt,
      });
    }
  }

  for (const msg of snapshot.swarm.messages) {
    if (msg.kind === "stall" || msg.text.includes("[escalation]")) {
      addItem({
        id: `msg:${msg.seq}`,
        kind: msg.kind === "stall" ? "member_stalled" : "model_escalation",
        target: msg.agent,
        taskCode: msg.task_code || undefined,
        severity: msg.text.includes("blocked to human") ? "critical" : "warn",
        summary: msg.text,
        at: msg.created_at,
      });
    }
  }

  for (let i = 0; i < snapshot.episodes.length; i += 1) {
    const ep = snapshot.episodes[i]!;
    if (ep.failure_pattern === "escalated_human" || ep.failure_pattern === "model_tier_escalation") {
      addItem({
        id: `ep:${ep.recorded_at}:${ep.failure_pattern}`,
        kind: "episode_escalation",
        target: ep.failure_pattern,
        severity: ep.failure_pattern === "escalated_human" ? "critical" : "warn",
        summary: ep.summary_redacted,
        at: ep.recorded_at,
      });
    }
  }

  return items;
}

export function buildEscalationDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): EscalationDeltaFrame | null {
  if (previous === null) return null;

  const prevItems = extractEscalations(previous);
  const nextItems = extractEscalations(next);

  const prevMap = new Map(prevItems.map((item) => [item.id, item]));
  const nextMap = new Map(nextItems.map((item) => [item.id, item]));

  const added: EscalationItem[] = [];
  for (const item of nextItems) {
    const old = prevMap.get(item.id);
    if (!old || old.summary !== item.summary || old.severity !== item.severity) {
      added.push(item);
    }
  }

  const resolvedIds: string[] = [];
  for (const old of prevItems) {
    if (!nextMap.has(old.id)) {
      resolvedIds.push(old.id);
    }
  }

  if (added.length === 0 && resolvedIds.length === 0) {
    return null;
  }

  return {
    event: "escalation.delta",
    generatedAt: next.generatedAt,
    added,
    resolvedIds,
    activeCount: nextItems.length,
    escalations: nextItems,
  };
}

export function buildAllDeltas(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): readonly ObservatoryDeltaFrame[] {
  if (previous === null) return [];
  const frames: ObservatoryDeltaFrame[] = [];
  const taskFrame = buildDelta(previous, next);
  if (taskFrame) frames.push(taskFrame);
  const agentFrame = buildAgentDelta(previous, next);
  if (agentFrame) frames.push(agentFrame);
  const swarmFrame = buildSwarmDelta(previous, next);
  if (swarmFrame) frames.push(swarmFrame);
  const leaseFrame = buildLeaseDelta(previous, next);
  if (leaseFrame) frames.push(leaseFrame);
  const escalationFrame = buildEscalationDelta(previous, next);
  if (escalationFrame) frames.push(escalationFrame);
  return frames;
}
