/**
 * T14 — Knowledge graph query engine (public barrel).
 *
 * Decomposed into cohesive modules:
 *   - `kg-rows.ts`        — shared row shapes + row coercion helpers.
 *   - `kg-two-hop.ts`     — `queryTwoHopContext` (2-hop neighborhood).
 *   - `kg-blast-radius.ts`— `queryBlastRadiusImpact` (recursive CTE impact).
 *   - `kg-subgraph.ts`    — `exportSubgraph` (compact nodes/edges export).
 *
 * Edge semantics (aligned with the reindexer in `src/brain/reindex.ts`):
 * `governed_by`, `decided_by`, `depends_on`, `owns_file`, `reads_file`,
 * `parent_of`, `documents`, `proved_by`, `failed_on`, `fixed_by`,
 * `projected_to`.
 *
 * All recursive traversals are cycle-safe: every CTE enforces
 * `depth < maxDepth` AND a visited-path guard
 * (`instr(path, ':' || urn || ':') = 0`) so cyclic graphs terminate.
 */

export {
  type TaskRow,
  type TwoHopContext,
  type BlastRadiusImpact,
  type SubgraphExport,
} from "./kg-rows.js";

export { queryTwoHopContext } from "./kg-two-hop.js";
export { queryBlastRadiusImpact } from "./kg-blast-radius.js";
export { exportSubgraph } from "./kg-subgraph.js";
