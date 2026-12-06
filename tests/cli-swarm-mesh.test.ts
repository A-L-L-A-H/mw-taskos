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

      const who = run(repo, ["mesh", "who", "--json"], homeEnv);
      expect(who.status).toBe(0);
      const whoParsed = JSON.parse(who.stdout) as { ok: boolean; count: number; presence: Array<{ agent: string }> };
      expect(whoParsed.ok).toBe(true);
      expect(whoParsed.presence.some((p) => p.agent === "w6-docs")).toBe(true);

      const waitHit = run(repo, ["mesh", "wait", "--since", "0", "--timeout", "1", "--json"], homeEnv);
      expect(waitHit.status).toBe(0);
      expect(JSON.parse(waitHit.stdout).timedOut).toBe(false);

      const waitTimeout = run(repo, ["mesh", "wait", "--since", String(posted.message.seq), "--timeout", "1", "--interval-ms", "100", "--json"], homeEnv);
      expect(waitTimeout.status).toBe(0);
      expect(JSON.parse(waitTimeout.stdout).timedOut).toBe(true);

      const badMesh = run(repo, ["mesh", "bogus"], homeEnv);
      expect(badMesh.status).toBe(1);
      expect(badMesh.stderr).toContain("unknown mesh subcommand: bogus");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("swarm add, model, thread, monitor, runtimes, status, and kill lifecycle", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-swarm-life-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, ["swarm", "title", "Lifecycle Board", "--json"]).status).toBe(0);

      const added = run(repo, ["swarm", "add", "worker", "--n", "2", "--brief", "check files", "--json"]);
      expect(added.status).toBe(0);
      const members = JSON.parse(added.stdout) as Array<{ member: { name: string } }>;
      expect(members.map((m) => m.member.name)).toEqual(["worker-1", "worker-2"]);

      const switched = run(repo, ["swarm", "model", "worker-1", "--model", "fast-tier", "--reason", "test", "--json"]);
      expect(switched.status).toBe(0);
      expect(JSON.parse(switched.stdout).model).toBe("fast-tier");

      const thread = run(repo, ["swarm", "thread", "--id", "t1", "--title", "Coverage", "--members", "worker-1,worker-2", "--json"]);
      expect(thread.status).toBe(0);
      expect(JSON.parse(thread.stdout).thread_id).toBe("t1");

      const monitor = run(repo, ["swarm", "monitor", "--stall-minutes", "60", "--json"]);
      expect(monitor.status).toBe(0);
      expect(JSON.parse(monitor.stdout)).toHaveProperty("stalled");

      const runtimes = run(repo, ["swarm", "runtimes", "--json"]);
      expect(runtimes.status).toBe(0);
      expect(Array.isArray(JSON.parse(runtimes.stdout).detected)).toBe(true);

      const status = run(repo, ["swarm", "status", "--json"]);
      expect(status.status).toBe(0);
      expect(JSON.parse(status.stdout).members.length).toBeGreaterThanOrEqual(2);

      const killed = run(repo, ["swarm", "kill", "worker-1", "--json"]);
      expect(killed.status).toBe(0);
      expect(JSON.parse(killed.stdout).killed).toBe(true);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
