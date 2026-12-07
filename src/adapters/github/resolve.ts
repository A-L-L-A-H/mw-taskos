/**
 * W1-03 — GitHub repair handlers for policy-bounded conflict resolution.
 *
 * These handlers consume `GitHubIssueOp[]` planned by `planGitHubOperations`
 * and apply only the repairs enabled by a `ResolutionPolicy`. Both functions
 * are bounded by `MAX_APPLY_BATCH`.
 *
 * Issue body assembly (including `## Catatan maintainer` preservation) is not
 * performed here. Consolidation is delegated to `applyGitHubOperations` through
 * the injected `apply` callback so duplicate-marker merges keep the same body
 * rules as the regular apply path.
 */

import type { ApplyReport, GitHubIssueOp, GitHubOperation } from "./types.js";
import { MAX_APPLY_BATCH } from "./types.js";
import type { ResolutionPolicy } from "../../reconciliation/resolver.js";

export { MAX_APPLY_BATCH } from "./types.js";

/**
 * Options for the GitHub repair handlers.
 *
 * `apply` runs one repair. It should delegate to `applyGitHubOperations` so the
 * managed block and `## Catatan maintainer` content survive consolidation.
 */
export interface GitHubResolveOptions {
  readonly policy: ResolutionPolicy;
  readonly maxBatch?: number;
  readonly apply?: (op: GitHubOperation) => Promise<{ ok: boolean; error?: string }>;
}

function maxBatchOf(options: GitHubResolveOptions): number {
  return options.maxBatch ?? MAX_APPLY_BATCH;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Consolidate duplicate managed markers.
 *
 * Only ops whose `operation` is `conflict` are considered. When the
 * `githubConflict` strategy is enabled and the batch is not exhausted, the
 * injected `apply` handler performs the consolidation. A thrown or explicitly
 * failed apply is reported as an error; a refusal with no error message is
 * reported as a conflict that needs human triage. Everything else is skipped.
 *
 * Duplicate markers are detected by `planGitHubOperations`; body assembly for
 * the consolidated issue must delegate to `applyGitHubOperations`.
 */
export async function applyGitHubConflict(
  ops: readonly GitHubIssueOp[],
  options: GitHubResolveOptions
): Promise<ApplyReport> {
  const conflicts: string[] = [];
  const errors: string[] = [];
  let applied = 0;
  let skipped = 0;
  let batch = 0;
  const maxBatch = maxBatchOf(options);

  for (const op of ops) {
    if (op.operation !== "conflict") {
      skipped += 1;
      continue;
    }

    if (!options.policy.strategies.githubConflict.enabled || !options.apply) {
      skipped += 1;
      continue;
    }

    if (batch >= maxBatch) {
      skipped += 1;
      continue;
    }

    try {
      const result = await options.apply(op.operation);
      if (result.ok) {
        applied += 1;
        batch += 1;
      } else if (result.error) {
        errors.push(`${op.key}: ${result.error}`);
      } else {
        conflicts.push(`${op.key}: duplicate managed marker could not be consolidated`);
      }
    } catch (error) {
      errors.push(`${op.key}: ${errorMessage(error)}`);
    }
  }

  return { applied, skipped, conflicts, errors };
}

/**
 * Reopen or escalate a closed issue with managed content drift.
 *
 * Only ops whose `operation` is `needs-triage` are considered. With the
 * `githubNeedsTriage` strategy disabled, every op is skipped. When enabled,
 * `action` decides the path: `reopen` attempts the injected `apply` (a thrown
 * or failed apply is reported as an error), while `escalate` records a conflict
 * for human triage without calling `apply`.
 *
 * Reopening keeps the existing issue body; `## Catatan maintainer` content is
 * preserved by `applyGitHubOperations` when that handler is used.
 */
export async function applyGitHubNeedsTriage(
  ops: readonly GitHubIssueOp[],
  options: GitHubResolveOptions
): Promise<ApplyReport> {
  const conflicts: string[] = [];
  const errors: string[] = [];
  let applied = 0;
  let skipped = 0;
  let batch = 0;
  const maxBatch = maxBatchOf(options);

  const triage = options.policy.strategies.githubNeedsTriage;

  for (const op of ops) {
    if (op.operation !== "needs-triage") {
      skipped += 1;
      continue;
    }

    if (!triage.enabled) {
      skipped += 1;
      continue;
    }

    if (triage.action === "escalate") {
      conflicts.push(`${op.key}: needs triage; escalation requires human review`);
      continue;
    }

    if (!options.apply || batch >= maxBatch) {
      skipped += 1;
      continue;
    }

    try {
      const result = await options.apply(op.operation);
      if (result.ok) {
        applied += 1;
        batch += 1;
      } else if (result.error) {
        errors.push(`${op.key}: ${result.error}`);
      } else {
        errors.push(`${op.key}: reopen was not applied`);
      }
    } catch (error) {
      errors.push(`${op.key}: ${errorMessage(error)}`);
    }
  }

  return { applied, skipped, conflicts, errors };
}
