/**
 * Agent Ecosystem Types
 */

export interface DetectedProcessAgent {
  readonly id: string;
  readonly name: string;
  readonly processCount: number;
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
