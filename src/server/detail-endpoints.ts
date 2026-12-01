/**
 * Read-only detail endpoints for Observatory Decision Cockpit.
 * - GET /api/proofs?plan_id=&task_code=  — proof chain detail
 * - GET /api/graph?plan_id=&center_urn=&max_hops=  — subgraph export
 * - GET /api/impact?target=&max_depth=  — blast radius impact
 * - GET /api/memory/pitfalls?task_urn=&paths=  — episodic memory pitfalls (read-only)
 *
 * Public API barrel — implementation lives in detail-shared / detail-proofs /
 * detail-graph / detail-memory.
 */

export { handleProofs } from "./detail-proofs.js";
export { handleGraph, handleImpact } from "./detail-graph.js";
export { handleMemoryPitfalls } from "./detail-memory.js";

/**
 * Register all detail endpoints in the observatory server.
 */
export function registerDetailEndpoints(): void {
  // Endpoint registration is handled inline in observatory-server.ts
  // This function documents the endpoints for capabilities metadata
}
