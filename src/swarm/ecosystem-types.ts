/**
 * Agent Ecosystem Types
 */

export interface DetectedProcessAgent {
  readonly id: string;
  readonly name: string;
  readonly processCount: number;
}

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
  readonly processCount?: number;
  readonly taskCode?: string;
  readonly source: "process" | "session-file" | "heartbeat" | "lease";
  readonly startedAt?: string;
  readonly lastSeenAt: string;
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
