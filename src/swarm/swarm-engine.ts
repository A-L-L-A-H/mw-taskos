/**
 * Universal Vendor-Agnostic Swarm Engine for `plan-taskos`.
 *
 * Replicates Antigravity's native swarm ergonomics (named roster, public sequence-numbered
 * blackboard with `@mentions` and `[done]` markers, blocking `wait`, stall monitor, thread
 * overview JSON, and clean termination) over WorkGraph SQLite + `.plan/.swarm/plan.json`
 * so ANY coding agent runtime (Antigravity, xKiro/KiroCrew, xKCode, Claude Code, Codex,
 * Gemini CLI, OpenCode, Cursor, Qoder, RockSoul, Magpie) shares one unified swarm plane.
 */

export * from "./types.js";
export { initOrTitleSwarm } from "./session-manager.js";
export { addSwarmWorker, switchSwarmModel, killSwarmMember } from "./member-manager.js";
export {
  postSwarmMessage,
  readSwarmBoard,
  waitSwarmBoard,
  upsertSwarmThread,
  monitorSwarmStalls,
  getSwarmSnapshot,
} from "./message-manager.js";
export { extractMentions } from "./utils.js";