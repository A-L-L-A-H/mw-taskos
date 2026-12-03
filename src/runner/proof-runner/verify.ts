/**
 * Verify Commands — executes task verification commands and captures results.
 */

import type { BrainStorageDriver } from "../../brain/storage.js";
import type { PlanTaskIR, VerifyCommandIR, LoadedPlanBundle } from "../../core/types.js";
import { executeVerifyCommands } from "../scope-gate.js";
import type { VerifyResult } from "./types.js";
import type { CompleteMicroTaskOptions, CompleteMicroTaskResult } from "./types.js";

export async function runVerification(
  task: PlanTaskIR,
  repoRoot: string,
  options: CompleteMicroTaskOptions
): Promise<VerifyResult[]> {
  const verifyCommands = task.verification.commands.map((c: VerifyCommandIR) => ({
    cmd: c.cmd,
    ...(c.cwd !== undefined ? { cwd: c.cwd } : {}),
    timeoutSec: 300,
    expectedExitCode: c.expected_exit_code ?? 0,
    ...(c.expected_output !== undefined ? { expectedOutput: c.expected_output } : {}),
  }));

  return executeVerifyCommands(verifyCommands, {
    cwd: repoRoot,
    runner: options.commandRunner,
  });
}

export function checkVerificationResults(results: VerifyResult[]): boolean {
  return results.some(
    (r) => r.exitCode !== r.expectedExitCode || !r.outputMatched
  );
}