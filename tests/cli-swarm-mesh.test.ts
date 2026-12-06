/**
 * Focused coverage for swarm/mesh CLI commands against the real built CLI.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initFixtureRepo } from "./helpers/git-fixture.js";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");

function run(repo: string, args: string[], env?: Record<string, string>) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
    env: { ...process.env, ...env },
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("swarm and mesh CLI commands", () => {
  it("swarm title/status/post/read round-trips on the blackboard", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-swarm-cli-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, ["swarm", "title", "Wave Board", "--json"]).status).toBe(0);
      const post = run(repo, ["swarm", "post", "@all [done] scoped test", "--json"]);
      expect(post.status).toBe(0);
      const posted = JSON.parse(post.stdout) as { ok?: boolean; seq?: number };
      expect(posted.ok || (posted.seq ?? 0) > 0).toBeTruthy();
      const read = run(repo, ["swarm", "read", "--since", "0", "--json"]);
      expect(read.status).toBe(0);
      expect(read.stdout).toContain("[done] scoped test");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("mesh announce/post/read round-trips on an isolated mesh store", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-mesh-cli-"));
    const homeEnv = { USERPROFILE: repo, HOME: repo };
    try {
      initFixtureRepo(repo);
      expect(
        run(
          repo,
          ["mesh", "announce", "--agent", "w6-docs", "--status", "working", "--files", "README.md", "--json"],
          homeEnv,
        ).status,
      ).toBe(0);
      const post = run(repo, ["mesh", "post", "--agent", "w6-docs", "mesh parity check", "--json"], homeEnv);
      expect(post.status).toBe(0);
      const posted = JSON.parse(post.stdout) as { message: { seq: number } };
      expect(posted.message.seq).toBeGreaterThan(0);
      const read = run(repo, ["mesh", "read", "--since", "0", "--json"], homeEnv);
      expect(read.status).toBe(0);
      expect(read.stdout).toContain("mesh parity check");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
