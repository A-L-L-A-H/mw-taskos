/**
 * T16 — Episodic Memory, Non-REM Sleep Consolidation & Protected-Gate
 * Invariant Synthesizer (public barrel).
 *
 * Decomposed into cohesive modules:
 *   - `em-types.ts`          — shapes, protected gates, row coercion, helpers.
 *   - `em-record.ts`         — `recordEpisode` (SQLite + graph edges +
 *                              Git-portable `episodes.jsonl` append).
 *   - `em-recall.ts`         — `recallPitfallsForPaths` (ranked pitfall recall).
 *   - `em-consolidation.ts`  — `runNonRemSleepConsolidation` (decay +
 *                              clustering + fail-closed constitutional guard).
 *
 * The `episodes.jsonl` file is the source of truth for cross-DB-portability:
 * deleting `.plan/.brain/taskos.sqlite` and re-running `reindexBrainFromRepo`
 * restores episodes from `.plan/memory/episodes.jsonl`.
 */

export {
  PROTECTED_GATES,
  type EpisodeInput,
  type RecordEpisodeResult,
  type PitfallMatch,
  type SemanticCandidate,
  type InvariantRuleProposal,
  type ConsolidationResult,
  type ConsolidationOptions,
} from "./em-types.js";

export { recordEpisode } from "./em-record.js";
export { recallPitfallsForPaths } from "./em-recall.js";
export { runNonRemSleepConsolidation } from "./em-consolidation.js";
