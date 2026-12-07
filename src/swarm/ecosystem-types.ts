/**
 * Agent Ecosystem Types
 */

export interface DetectedProcessAgent {
  readonly id: string;
  readonly name: string;
  readonly processCount: number;
}

export type TelemetryLiveness = "alive" | "working" | "waiting" | "stalled" | "dead" | "errored" | "offline";

export interface AgentSessionTelemetry {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly sessionId: string;
  readonly status: "working" | "active" | "idle" | "waiting" | "offline";
  readonly model?: string;
  readonly projectName?: string;
  readonly projectPath?: string;
  readonly pid?: number;
  readonly ppid?: number;
  /** ISO-8601 OS process creation time (CIM CreationDate / POSIX ps lstart). */
  readonly processStartTime?: string;
  readonly cwd?: string;
  /** Secret-redacted command line summary. */
  readonly commandLine?: string;
  readonly processCount?: number;
  readonly taskCode?: string;
  readonly source: "process" | "session-file" | "heartbeat" | "lease";
  readonly startedAt?: string;
  readonly lastSeenAt: string;
  readonly parentMember?: string;
  readonly parentSessionId?: string;
  readonly depth?: number;
  readonly jobId?: string;
  readonly hostId?: string;
  readonly lastHeartbeatAt?: string;
  readonly crashReason?: string;
  readonly liveness?: TelemetryLiveness;
}

/** Point-in-time telemetry snapshot of one agent (flat, hierarchy-aware). */
export interface AgentTelemetrySnapshot {
  readonly sessionId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly liveness: TelemetryLiveness;
  readonly parentMember: string;
  readonly parentSessionId: string;
  readonly depth: number;
  readonly jobId: string;
  readonly pid: number | null;
  readonly processStartTime: string;
  readonly hostId: string;
  readonly lastHeartbeatAt: string;
  readonly crashReason: string;
  readonly lastSeenAt: string;
}

/** Parent -> subagent tree node rendered by the Observatory. */
export interface ObservatoryHierarchyNode extends AgentTelemetrySnapshot {
  readonly children: readonly ObservatoryHierarchyNode[];
}

export interface AgentEcosystemEntry {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly installed: boolean;
  readonly running: boolean;
  readonly processCount: number;
  readonly skillSynced: boolean;
  readonly steeringSynced: boolean;
  readonly mcpConfigured: boolean;
  readonly homePaths: readonly string[];
  readonly activeSessions?: readonly AgentSessionTelemetry[];
  readonly activeModel?: string;
  readonly activeProjects?: readonly string[];
  readonly lastActivityAt?: string;
}

export interface AgentAdapterSpec {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly processNeedles: readonly string[];
  readonly detectRelPaths: readonly string[];
  readonly skillRelPath?: string;
  readonly steeringRelPath?: string;
  readonly mcpConfigRelPath?: string;
  readonly universalStandard?: boolean;
}
