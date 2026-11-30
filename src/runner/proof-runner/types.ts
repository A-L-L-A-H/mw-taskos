/**
 * Proof Runner Types — shared interfaces for task completion and proof sealing.
 */

import type { ModelTier } from "../../core/types.js";

export interface CompleteMicroTaskOptions {
  readonly autoCommit?: boolean;
  readonly requireCleanScope?: boolean;
  readonly sessionId: string;
  readonly agentRuntime: string;
  readonly modelTier?: ModelTier;
  readonly nowIso?: string;
  readonly baselineDirtyFiles?: readonly string[];
  readonly gitRunner?: GitRunner;
  readonly commandRunner?: CommandRunner;
}

export interface CompleteMicroTaskResult {
  readonly ok: boolean;
  readonly taskCode: string;
  readonly proofPath?: string;
  readonly commitSha?: string;
  readonly error?: string;
  readonly blocked?: boolean;
  readonly nextReadyFrontier?: readonly string[];
  readonly nextModelTier?: ModelTier;
  readonly attempts?: number;
}

export interface FailureInfo {
  readonly taskCode: string;
  readonly planId: string;
  readonly verifyResults: VerifyResult[];
  readonly scopeCheck: ScopeCheckResult;
  readonly attemptNumber: number;
  readonly reason?: string;
}

export interface GitRunner {
  (cmd: string, cwd: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export interface CommandRunner {
  (
    cmd: string,
    options: { cwd: string; shell: string; timeoutSec: number }
  ): Promise<{ stdout: string; stderr: string; exitCode: number; signal?: string }>;
}

export interface VerifyResult {
  readonly cmd: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly stdoutSha256: string;
  readonly stderrSha256: string;
  readonly redactedExcerpt: string;
  readonly expectedExitCode: number;
  readonly outputMatched: boolean;
}

export interface ScopeCheckResult {
  readonly ok: boolean;
  readonly ownedChanged: readonly string[];
  readonly outOfScopeFiles: readonly string[];
  readonly baselineDirtyFiles?: readonly string[];
}