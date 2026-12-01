/**
 * Shared type contracts for the TaskOS Observatory discovery radar.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import type { ActiveLease } from "../runner/lease-manager.js";
import type { HeartbeatRecord } from "../cli-ops.js";
import type {
  AgentEcosystemEntry,
  AgentSessionTelemetry,
  DetectedProcessAgent,
} from "../swarm/agent-ecosystem.js";
import type { SwarmSnapshot } from "../swarm/swarm-engine.js";

export interface DiscoveredService {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly url: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export type { AgentSessionTelemetry, DetectedProcessAgent };

export interface WorkspaceRepoState {
  readonly name: string;
  readonly branch: string;
  readonly dirtyCount: number;
}

export interface ObservatoryTaskRow {
  readonly code: string;
  readonly urn: string;
  readonly planId: string;
  readonly waveId: string;
  readonly title: string;
  readonly status: string;
  readonly tier: string;
  readonly risk: string;
  readonly attempts: number;
  readonly ownerFiles: readonly string[];
  readonly dependsOn: readonly string[];
  readonly ready: boolean;
  readonly kind: "task" | "milestone" | "epic" | "subtask" | "gate";
  readonly deliveryStage: "local" | "verified_dev" | "in_main" | "released" | "na";
  readonly ownerGlobs: readonly string[];
  readonly invariants: readonly { readonly id: string; readonly rule: string }[];
  readonly doNot: readonly string[];
  readonly verifyCommands: readonly {
    readonly cmd: string;
    readonly expectedExitCode?: number;
    readonly expectedOutput?: string;
  }[];
  readonly acceptanceCriteria: readonly string[];
  readonly depth: number;
  readonly onCriticalPath: boolean;
}

export interface ObservatoryPlanSnapshot {
  readonly planId: string;
  readonly title: string;
  readonly total: number;
  readonly done: number;
  readonly blocked: number;
  readonly inProgress: number;
  readonly pct: number;
  readonly frontier: readonly string[];
  readonly waves: readonly { id: string; title: string; done: number; total: number }[];
  readonly tasks: readonly ObservatoryTaskRow[];
}

export interface ObservatoryHealthSummary {
  readonly readyTasks: number;
  readonly blockedTasks: number;
  readonly inProgressTasks: number;
  readonly activeLeases: number;
  readonly staleLeases: number;
  readonly dirtyRepositories: number;
  readonly offlineServices: number;
  readonly proofCount: number;
}

export interface ObservatoryNextAction {
  readonly kind: "claim" | "inspect" | "recover" | "verify" | "idle";
  readonly label: string;
  readonly planId?: string;
  readonly taskCode?: string;
  readonly reason: string;
}

export interface ObservatoryTimelineEvent {
  readonly id: string;
  readonly kind: "heartbeat" | "lease" | "proof" | "artifact";
  readonly at: string;
  readonly label: string;
  readonly detail: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface ObservatoryArtifact {
  readonly id: string;
  readonly path: string;
  readonly kind: "proof" | "evidence" | "report" | "screenshot" | "other";
  readonly sha256: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface DagNodeSnapshot {
  readonly code: string;
  readonly urn: string;
  readonly title: string;
  readonly state: "done" | "active" | "ready" | "blocked" | "skipped";
  readonly depth: number;
  readonly dependsOn: readonly string[];
  readonly ownerFiles: readonly string[];
  readonly onCriticalPath: boolean;
  readonly priority: string;
  readonly waveOrder: number;
}

export interface DagSnapshot {
  readonly planId: string;
  readonly nodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly adjacency: readonly { readonly from: string; readonly to: string }[];
}

export interface ServiceSample {
  readonly serviceId: string;
  readonly timestamp: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export interface EpisodeMetadata {
  readonly id: string;
  readonly kind: string;
  readonly summaryRedacted: string;
  readonly failurePattern: string;
  readonly recordedAt: string;
  readonly taskUrn?: string;
  readonly taskCode?: string;
  readonly path?: string;
  readonly importance: number;
  readonly accessCount: number;
  readonly status: string;
  readonly provenanceHash: string;
}

export type ObservatoryProofRow = {
  task_code: string;
  plan_id: string;
  envelope_sha256: string;
  recorded_at: string;
};

export type ObservatoryEpisodeRow = {
  kind: string;
  summary_redacted: string;
  failure_pattern: string;
  recorded_at: string;
};

export interface ObservatorySnapshot {
  readonly generatedAt: string;
  readonly repoRoot: string;
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly health: ObservatoryHealthSummary;
  readonly nextAction: ObservatoryNextAction;
  readonly artifacts: readonly ObservatoryArtifact[];
  readonly timeline: readonly ObservatoryTimelineEvent[];
  readonly leases: readonly ActiveLease[];
  readonly heartbeats: readonly HeartbeatRecord[];
  readonly proofs: readonly ObservatoryProofRow[];
  readonly episodes: readonly ObservatoryEpisodeRow[];
  readonly services: readonly DiscoveredService[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly agentEcosystem: readonly AgentEcosystemEntry[];
  readonly agentSessions?: readonly AgentSessionTelemetry[];
  readonly swarm: SwarmSnapshot;
  readonly repos: readonly WorkspaceRepoState[];
  readonly dag: readonly DagSnapshot[];
  readonly serviceSamples: readonly ServiceSample[];
  readonly episodeMetadata: readonly EpisodeMetadata[];
}

export type BrainStore = BrainStorageDriver;
