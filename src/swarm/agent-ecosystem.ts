/**
 * Vendor-Agnostic Agent Ecosystem Scanner & Universal Skill / Steering Sync.
 * Automatically discovers BOTH declarative coding-agent conventions AND any `~/.<agent>`
 * directory carrying `skills/`, `steering/`, `rules/`, or `settings/mcp.json` — ZERO
 * vendor lock-in! Also loads optional user overrides from `~/.plan-taskos/adapters.json`.
 */

export * from "./ecosystem-types.js";
export { BUILTIN_AGENT_ADAPTERS, extraAppDataHints } from "./builtin-adapters.js";
export {
  discoverDynamicAgentAdapters,
  detectRunningAgents,
  detectAgentEcosystem,
} from "./detector.js";
export {
  parseModelFromCommandLine,
  parseProjectFromCommandLine,
  readAgentModelHint,
  readAgentProjectHint,
  correlateHeartbeatAndLeaseSessions,
  inspectRunningAgentProcesses,
  collectAgentTelemetry,
} from "./agent-telemetry.js";
export { syncEcosystemSkillsAndSteering } from "./sync-manager.js";
