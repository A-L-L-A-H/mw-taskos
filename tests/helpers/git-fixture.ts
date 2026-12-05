/**
 * Quiet, cross-platform git helpers for Vitest fixtures.
 *
 * All calls use spawnSync with argument arrays (shell: false), so there is no
 * Node DEP0190 warning and no shell quoting ambiguity on Windows. Config is
 * scoped to each local fixture repo via `-c` flags, and output is captured
 * instead of leaking LF→CRLF / detached-HEAD advice into the test log.
 */
import { spawnSync } from "node:child_process";

export interface GitFixtureResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function gitFixture(repo: string, ...args: readonly string[]): GitFixtureResult {
  const result = spawnSync(
    "git",
    [
      "-c",
      "core.autocrlf=false",
      "-c",
      "advice.detachedHead=false",
      "--no-pager",
      ...args,
    ],
    {
      cwd: repo,
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    }
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function gitFixtureOrThrow(repo: string, ...args: readonly string[]): GitFixtureResult {
  const result = gitFixture(repo, ...args);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result;
}

export function initFixtureRepo(repo: string, branch = "main"): void {
  gitFixtureOrThrow(repo, "init", "--initial-branch=" + branch);
  gitFixtureOrThrow(repo, "config", "user.name", "Test User");
  gitFixtureOrThrow(repo, "config", "user.email", "test@example.com");
  gitFixtureOrThrow(repo, "config", "core.hooksPath", "/dev/null");
}

export function commitFixtureAll(repo: string, message: string): void {
  gitFixtureOrThrow(repo, "add", "-A");
  gitFixtureOrThrow(repo, "commit", "--quiet", "-m", message);
}
