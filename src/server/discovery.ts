/**
 * Auto-Discovery Radar for TaskOS Observatory.
 * Discovers local plans, active leases, coding agents, loopback services, and workspace git repos.
 *
 * Public API barrel — implementation lives in discovery-types / discovery-services /
 * discovery-insights / discovery-snapshot.
 */

export type {
  DagNodeSnapshot,
  DagSnapshot,
  DiscoveredService,
  EpisodeMetadata,
  ObservatoryArtifact,
  ObservatoryHealthSummary,
  ObservatoryNextAction,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  ObservatoryTimelineEvent,
  ServiceSample,
  WorkspaceRepoState,
} from "./discovery-types.js";
export type { DetectedProcessAgent } from "./discovery-types.js";

export { probeLocalServices, LOOPBACK_SERVICES } from "./discovery-services.js";
export { scanWorkspaceRepos } from "./discovery-services.js";
export { collectArtifacts, buildTimeline, deriveNextAction } from "./discovery-insights.js";
export { buildPlanSnapshot, buildDagSnapshot, collectObservatorySnapshot } from "./discovery-snapshot.js";
export { detectRunningAgents } from "../swarm/agent-ecosystem.js";
