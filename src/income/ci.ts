/**
 * Income Engine — CI gate (W1-05).
 *
 * Resolves the CI check-run state for one exact commit SHA by calling the
 * GitHub CLI. Fail-closed: `unavailable` is never treated as green, so an
 * offline or unauthenticated environment seals no release atoms.
 *
 * The runner is injectable so unit tests never touch the network.
 */

import { execFileSync } from "node:child_process";
import type { CiState } from "./types.js";

/** Injection point for running a command. Defaults to `execFileSync` on `gh`. */
export type CiCommandRunner = (args: readonly string[]) => string;

export interface CiStateResult {
  readonly state: CiState;
  readonly runId: string;
  readonly runUrl: string;
  readonly source: string;
  /** Human-readable reason, set whenever the state is not `green`. */
  readonly reason: string;
}

const DEFAULT_SOURCE = "github-check-runs";

export const UNAVAILABLE_RESULT: CiStateResult = Object.freeze({
  state: "unavailable",
  runId: "",
  runUrl: "",
  source: DEFAULT_SOURCE,
  reason: "ci check-runs could not be observed (network, auth or tooling missing)",
});

/** Default runner: `gh api repos/<slug>/commits/<sha>/check-runs`. */
export function ghCheckRunsRunner(args: readonly string[]): string {
  return execFileSync("gh", args.map(String), {
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const SHA_PATTERN = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;

export function isExactCommitSha(sha: string): boolean {
  return SHA_PATTERN.test(sha.trim());
}

/**
 * Derive `owner/repo` from the repository remote.
 *
 * Accepts SSH (`git@host:owner/repo.git`), HTTPS and scp-like forms.
 * Returns `null` when no origin remote exists or it is not a project URL.
 */
export function parseSlugFromRemoteUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  let match = /^git@[^:]+:([^/]+)\/([^/]+?)(?:\.git)?$/.exec(trimmed);
  if (match) return `${match[1]}/${match[2]}`;

  match = /^ssh:\/\/[^/]+\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(trimmed);
  if (match) return `${match[1]}/${match[2]}`;

  match = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(trimmed);
  if (match) return `${match[1]}/${match[2]}`;

  match = /^ssh:\/\/git@[^/]+\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(trimmed);
  if (match) return `${match[1]}/${match[2]}`;

  return null;
}

interface RawCheckRun {
  readonly id?: number;
  readonly name?: string;
  readonly status?: string;
  readonly conclusion?: string | null;
  readonly html_url?: string;
}

interface RawCheckRunsResponse {
  readonly check_runs?: readonly RawCheckRun[];
}

/** Map raw GitHub check-run entries to a single CI state. Fail-closed. */
export function classifyCheckRuns(checkRuns: readonly RawCheckRun[]): {
  readonly state: CiState;
  readonly reason: string;
} {
  if (checkRuns.length === 0) {
    return { state: "unavailable", reason: "commit has no check runs recorded" };
  }
  const pending = checkRuns.filter((r) => r.status !== "completed");
  if (pending.length > 0) {
    return { state: "pending", reason: `${pending.length} check run(s) still running` };
  }
  const failing = checkRuns.filter(
    (r) => r.conclusion !== "success" && r.conclusion !== "neutral" && r.conclusion !== "skipped"
  );
  if (failing.length > 0) {
    const names = failing
      .map((r) => r.name ?? String(r.id ?? "?"))
      .slice(0, 3)
      .join(", ");
    return { state: "red", reason: `failing check run(s): ${names}` };
  }
  return { state: "green", reason: `${checkRuns.length} check run(s) concluded successfully` };
}

/**
 * Resolve the CI state for an exact commit SHA.
 *
 * `slug` overrides the remote-derived `owner/repo`. When the caller omits it,
 * the origin URL is read from git inside `repoRoot`. Any error — no remote,
 * missing `gh`, no auth, network failure — resolves to `unavailable`.
 */
export function resolveCiState(
  repoRoot: string,
  sha: string,
  slug?: string,
  runner: CiCommandRunner = ghCheckRunsRunner
): CiStateResult {
  const trimmedSha = sha.trim().toLowerCase();
  if (!isExactCommitSha(trimmedSha)) {
    return { ...UNAVAILABLE_RESULT, reason: `commit SHA is not a full 40- or 64-hex digest: ${sha}` };
  }

  let effectiveSlug = slug?.trim();
  if (!effectiveSlug) {
    try {
      const url = execFileSync("git", ["-C", repoRoot, "remote", "get-url", "origin"], {
        encoding: "utf8",
        timeout: 5_000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const parsed = parseSlugFromRemoteUrl(url);
      if (!parsed) {
        return { ...UNAVAILABLE_RESULT, reason: "origin remote is not a project URL" };
      }
      effectiveSlug = parsed;
    } catch {
      return { ...UNAVAILABLE_RESULT, reason: "origin remote could not be read" };
    }
  }

  let parsedResponse: RawCheckRunsResponse;
  try {
    const stdout = runner([
      "api",
      `repos/${effectiveSlug}/commits/${trimmedSha}/check-runs`,
    ]);
    parsedResponse = JSON.parse(stdout) as RawCheckRunsResponse;
  } catch (error) {
    return {
      ...UNAVAILABLE_RESULT,
      reason: `gh api failed: ${(error as Error).message.split("\n")[0] ?? "unknown error"}`,
    };
  }

  const rawCheckRuns: unknown = parsedResponse.check_runs;
  const checkRuns: readonly RawCheckRun[] = Array.isArray(rawCheckRuns)
    ? (rawCheckRuns as readonly RawCheckRun[])
    : [];
  const { state, reason } = classifyCheckRuns(checkRuns);
  const first = checkRuns[0];
  return {
    state,
    runId: first?.id ? String(first.id) : "",
    runUrl: first?.html_url ?? "",
    source: DEFAULT_SOURCE,
    reason,
  };
}
