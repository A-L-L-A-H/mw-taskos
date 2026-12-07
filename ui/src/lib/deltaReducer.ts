/**
 * Client-side application of typed Observatory SSE delta frames.
 *
 * The server sends a full snapshot as the reconciliation baseline and emits
 * incremental delta frames (`task.update`, `agent.delta`, `swarm.delta`,
 * `lease.delta`, `escalation.delta`) whenever state moves.
 */

import type {
  ActiveLeaseRow,
  AgentEcosystemEntry,
  AgentSessionTelemetry,
  DetectedProcessAgent,
  EscalationItem,
  ObservatorySnapshot,
  SwarmMemberRow,
  SwarmMessageRow,
  SwarmSessionRow,
  SwarmThreadRow,
} from "../types.js";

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
  readonly upserted: readonly ActiveLeaseRow[];
  readonly removed: readonly { readonly taskUrn: string; readonly sessionId: string }[];
  readonly activeLeases: number;
  readonly staleLeases: number;
}

export interface EscalationDeltaFrame {
  readonly event: "escalation.delta";
  readonly generatedAt: string;
  readonly added: readonly EscalationItem[];
  readonly resolvedIds: readonly string[];
  readonly activeCount: number;
  readonly escalations?: readonly EscalationItem[];
}

export type ObservatoryDeltaFrame =
  | TaskUpdateFrame
  | AgentDeltaFrame
  | SwarmDeltaFrame
  | LeaseDeltaFrame
  | EscalationDeltaFrame;

export function applyDelta(
  snapshot: ObservatorySnapshot,
  frame: TaskUpdateFrame
): ObservatorySnapshot {
  if (frame.tasks.length === 0) return snapshot;

  const updates = new Map<string, TaskUpdate>();
  for (const update of frame.tasks) {
    updates.set(`${update.planId}:${update.code}`, update);
  }

  let touched = false;

  const plans = snapshot.plans.map((plan) => {
    let planTouched = false;
    const tasks = plan.tasks.map((task) => {
      const update = updates.get(`${plan.planId}:${task.code}`) ?? updates.get(`:${task.code}`);
      if (!update) return task;
      planTouched = true;
      return {
        ...task,
        status: update.status,
        attempts: update.attempts,
        ready: update.ready,
      };
    });
    if (!planTouched) return plan;
    touched = true;
    const done = tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
    const blocked = tasks.filter((t) => t.status === "blocked").length;
    const inProgress = tasks.filter((t) => t.status === "in_progress").length;
    const pct = tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100);
    return { ...plan, tasks, done, blocked, inProgress, pct };
  });

  if (!touched) return snapshot;

  const readyTasks = plans.reduce(
    (sum, p) => sum + p.tasks.filter((t) => t.ready && t.status !== "done" && t.status !== "skipped").length,
    0,
  );
  const blockedTasks = plans.reduce((sum, p) => sum + p.blocked, 0);
  const inProgressTasks = plans.reduce((sum, p) => sum + p.inProgress, 0);

  return {
    ...snapshot,
    generatedAt: frame.generatedAt,
    plans,
    health: {
      ...snapshot.health,
      readyTasks,
      blockedTasks,
      inProgressTasks,
    },
  };
}

export function applyAgentDelta(
  snapshot: ObservatorySnapshot,
  frame: AgentDeltaFrame
): ObservatorySnapshot {
  const removed = new Set(frame.removedSessionIds);
  const byId = new Map<string, AgentSessionTelemetry>();
  for (const session of snapshot.agentSessions ?? []) {
    if (!removed.has(session.id)) {
      byId.set(session.id, session);
    }
  }
  for (const session of frame.upsertedSessions) {
    byId.set(session.id, session);
  }

  return {
    ...snapshot,
    generatedAt: frame.generatedAt,
    agentSessions: [...byId.values()],
    ...(frame.ecosystem ? { agentEcosystem: frame.ecosystem } : {}),
    ...(frame.detectedAgents ? { detectedAgents: frame.detectedAgents } : {}),
  };
}

export function applySwarmDelta(
  snapshot: ObservatorySnapshot,
  frame: SwarmDeltaFrame
): ObservatorySnapshot {
  const removed = new Set(frame.removedMemberNames);
  const memberMap = new Map<string, SwarmMemberRow>();
  for (const member of snapshot.swarm.members) {
    if (!removed.has(member.name)) {
      memberMap.set(member.name, member);
    }
  }
  for (const member of frame.upsertedMembers) {
    memberMap.set(member.name, member);
  }

  const msgMap = new Map<number, SwarmMessageRow>();
  for (const msg of snapshot.swarm.messages) {
    msgMap.set(msg.seq, msg);
  }
  for (const msg of frame.newMessages) {
    msgMap.set(msg.seq, msg);
  }
  const messages = [...msgMap.values()].sort((a, b) => a.seq - b.seq);

  return {
    ...snapshot,
    generatedAt: frame.generatedAt,
    swarm: {
      session: frame.sessionChanged !== undefined ? frame.sessionChanged : snapshot.swarm.session,
      members: [...memberMap.values()],
      messages,
      threads: frame.threads ?? snapshot.swarm.threads,
      head: Math.max(snapshot.swarm.head, frame.head),
      stalledMembers: frame.stalledMembers,
    },
  };
}

function leaseKey(lease: ActiveLeaseRow): string {
  return `${lease.taskUrn}::${lease.sessionId}`;
}

export function applyLeaseDelta(
  snapshot: ObservatorySnapshot,
  frame: LeaseDeltaFrame
): ObservatorySnapshot {
  const removedKeys = new Set(frame.removed.map((r) => `${r.taskUrn}::${r.sessionId}`));
  const leaseMap = new Map<string, ActiveLeaseRow>();
  for (const lease of snapshot.leases) {
    const key = leaseKey(lease);
    if (!removedKeys.has(key)) {
      leaseMap.set(key, lease);
    }
  }
  for (const lease of frame.upserted) {
    leaseMap.set(leaseKey(lease), lease);
  }

  return {
    ...snapshot,
    generatedAt: frame.generatedAt,
    leases: [...leaseMap.values()],
    health: {
      ...snapshot.health,
      activeLeases: frame.activeLeases,
      staleLeases: frame.staleLeases,
    },
  };
}

export function applyEscalationDelta(
  snapshot: ObservatorySnapshot,
  frame: EscalationDeltaFrame
): ObservatorySnapshot {
  if (frame.escalations) {
    return {
      ...snapshot,
      generatedAt: frame.generatedAt,
      escalations: frame.escalations,
    };
  }
  const resolved = new Set(frame.resolvedIds);
  const escMap = new Map<string, EscalationItem>();
  for (const item of snapshot.escalations ?? []) {
    if (!resolved.has(item.id)) {
      escMap.set(item.id, item);
    }
  }
  for (const item of frame.added) {
    escMap.set(item.id, item);
  }
  return {
    ...snapshot,
    generatedAt: frame.generatedAt,
    escalations: [...escMap.values()],
  };
}
