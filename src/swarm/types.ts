/**
 * Swarm Engine Types - Universal Vendor-Agnostic Swarm Types
 *
 * Core type definitions for the WorkGraph Universal Swarm.
 */

export type SwarmRole = "worker" | "verifier" | "monitor" | "coordinator";
export type SwarmMemberState = "waiting" | "working" | "stopped" | "killed" | "errored";
export type SwarmMessageKind = "brief" | "post" | "done" | "stall" | "system";

export interface SwarmSessionRow {
  readonly swarm_id: string;
  readonly plan_id: string;
  readonly title: string;
  readonly coordinator_runtime: string;
  readonly workspace_root: string;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface SwarmMemberRow {
  readonly name: string;
  readonly swarm_id: string;
  readonly role: SwarmRole;
  readonly runtime: string;
  readonly model: string;
  readonly model_tier: string;
  readonly state: SwarmMemberState;
  readonly workspace_mode: string;
  readonly workspace_path: string;
  readonly task_code: string;
  readonly task_urn: string;
  readonly pid: number | null;
  readonly last_read_seq: number;
  readonly last_post_seq: number;
  readonly last_active_at: string;
  readonly meta_json: string;
  /** W3 hierarchy / process identity (optional on legacy rows). */
  readonly parent_member?: string;
  readonly depth?: number;
  readonly job_id?: string;
  readonly process_start_time?: string;
  readonly host_id?: string;
  readonly last_heartbeat_at?: string;
  readonly crash_reason?: string;
}

/** Camel-case view of a swarm member with hierarchy & process identity. */
export interface SwarmMember {
  readonly name: string;
  readonly swarmId: string;
  readonly role: SwarmRole;
  readonly state: SwarmMemberState;
  readonly parentMember: string;
  readonly parentSessionId: string;
  readonly depth: number;
  readonly jobId: string;
  readonly pid: number | null;
  readonly processStartTime: string;
  readonly hostId: string;
  readonly lastHeartbeatAt: string;
  readonly crashReason: string;
}

export function toSwarmMember(row: SwarmMemberRow): SwarmMember {
  return {
    name: row.name,
    swarmId: row.swarm_id,
    role: row.role,
    state: row.state,
    parentMember: row.parent_member ?? "",
    parentSessionId: row.parent_member ?? "",
    depth: row.depth ?? 0,
    jobId: row.job_id ?? "",
    pid: row.pid ?? null,
    processStartTime: row.process_start_time ?? "",
    hostId: row.host_id ?? "",
    lastHeartbeatAt: row.last_heartbeat_at ?? "",
    crashReason: row.crash_reason ?? "",
  };
}

export interface SwarmMessageRow {
  readonly seq: number;
  readonly swarm_id: string;
  readonly agent: string;
  readonly kind: SwarmMessageKind;
  readonly text: string;
  readonly mentions_json: string;
  readonly task_code: string;
  readonly created_at: string;
}

export interface SwarmThreadRow {
  readonly thread_id: string;
  readonly swarm_id: string;
  readonly title: string;
  readonly goal: string;
  readonly members_json: string;
  readonly status: string;
  readonly updated_at: string;
}

export interface SwarmSnapshot {
  readonly session: SwarmSessionRow | null;
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
  readonly threads: readonly SwarmThreadRow[];
  readonly head: number;
  readonly stalledMembers: readonly string[];
}

export interface InitOrTitleSwarmInput {
  readonly title: string;
  readonly planId?: string;
  readonly coordinatorRuntime?: string;
  readonly swarmId?: string;
}

export interface AddSwarmWorkerInput {
  readonly name: string;
  readonly swarmId?: string;
  readonly planId?: string;
  readonly taskCode?: string;
  readonly role?: SwarmRole;
  readonly runtime?: string;
  readonly model?: string;
  readonly modelTier?: string;
  readonly workspaceMode?: "inherit" | "worktree";
  readonly brief?: string;
  readonly spawn?: boolean;
}

export interface AddSwarmWorkerResult {
  readonly member: SwarmMemberRow;
  readonly briefSeq: number;
  readonly briefText: string;
}

export interface PostSwarmMessageInput {
  readonly agent: string;
  readonly text: string;
  readonly kind?: SwarmMessageKind;
  readonly taskCode?: string;
  readonly swarmId?: string;
}

export interface ReadSwarmBoardInput {
  readonly swarmId?: string;
  readonly since?: number;
  readonly seqs?: readonly number[];
  readonly limit?: number;
  readonly readerAgent?: string;
}

export interface ReadSwarmBoardResult {
  readonly messages: readonly SwarmMessageRow[];
  readonly head: number;
}

export interface WaitSwarmBoardInput {
  readonly agent: string;
  readonly since: number;
  readonly swarmId?: string;
  readonly mentionsOnly?: boolean;
  readonly timeoutSec?: number;
  readonly pollMs?: number;
}

export interface WaitSwarmBoardResult {
  readonly woken: boolean;
  readonly messages: readonly SwarmMessageRow[];
  readonly head: number;
}

export interface SwitchSwarmModelInput {
  readonly name: string;
  readonly model: string;
  readonly reason?: string;
  readonly swarmId?: string;
}

export interface UpsertSwarmThreadInput {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly members: readonly string[];
  readonly swarmId?: string;
}

export interface MonitorSwarmStallsInput {
  readonly swarmId?: string;
  readonly stallMinutes?: number;
}

export interface MonitorSwarmStallsResult {
  readonly stalled: readonly string[];
  readonly notifiedSeqs: readonly number[];
}

export interface KillSwarmMemberInput {
  readonly name: string;
}

export interface KillSwarmMemberResult {
  readonly killed: boolean;
  readonly pidStopped: boolean;
}

export interface GetSwarmSnapshotInput {
  readonly swarmId?: string;
}