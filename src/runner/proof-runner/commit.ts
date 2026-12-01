/**
 * Atomic Commit — stages and commits only owned files + plan files.
 */

import { execFileSync } from "node:child_process";
import type { LoadedPlanBundle, PlanTaskIR } from "../../core/types.js";

export async function atomicCommit(
  repoRoot: string,
  ownedChanged: readonly string[],
  bundle: LoadedPlanBundle,
  taskId: string,
  task: PlanTaskIR
): Promise<string> {
  // Stage only owned files + plan files
  const planFiles = [
    `.plan/${bundle.manifest.plan_id}/waves/`,
    `.plan/${bundle.manifest.plan_id}/evidence/${taskId}.proof.json`,
  ];

  const commitMsg = `chore(${taskId.toLowerCase()}): ${task.title}`;

  try {
    const commitPaths = [...ownedChanged, ...planFiles];

    // Stage only owned files + plan files
    execFileSync("git", ["add", "--", ...commitPaths], {
      cwd: repoRoot,
      encoding: "utf8",
    });

    // Commit with retry on pre-commit fix
    let committed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        execFileSync(
          "git",
          ["commit", "--only", "-m", commitMsg, "--", ...commitPaths],
          {
            cwd: repoRoot,
            encoding: "utf8",
          }
        );
        committed = true;
        break;
      } catch {
        if (attempt === 0) {
          // Pre-commit may have auto-fixed; retry once
          continue;
        }
        throw new Error("Commit failed after pre-commit retry");
      }
    }

    if (!committed) {
      throw new Error("Commit failed");
    }

    // Get commit SHA
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    return sha;
  } catch (e) {
    throw new Error(`Atomic commit failed: ${(e as Error).message}`, {
      cause: e as Error,
    });
  }
}