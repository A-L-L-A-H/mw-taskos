import type {
  GitHubIssueOp,
  ApplyReport,
  GitHubTransport,
} from "./types.js";
import { MAX_APPLY_BATCH } from "./types.js";

/**
 * Apply operations via the injected transport with a hard batch cap of 5.
 */
export async function applyGitHubOperations(
  ops: readonly GitHubIssueOp[],
  transport: GitHubTransport
): Promise<ApplyReport> {
  const conflicts: string[] = [];
  const errors: string[] = [];
  let applied = 0;

  const batch = ops.slice(0, MAX_APPLY_BATCH);
  const skipped = ops.length - batch.length;

  for (const op of batch) {
    try {
      if (op.operation === "noop") continue;
      if (op.operation === "create") {
        await transport.createIssue({ title: op.title ?? op.key, body: op.body ?? "", labels: op.labels });
        applied++;
      } else if (op.operation === "update" && op.issueNumber !== undefined) {
        await transport.updateIssue(op.issueNumber, { title: op.title, body: op.body, labels: op.labels });
        applied++;
      }
    } catch (e) {
      errors.push(`${op.key}: ${(e as Error).message}`);
    }
  }

  return { applied, skipped, conflicts, errors };
}