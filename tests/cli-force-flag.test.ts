/**
 * CLI `--force` flag regression tests.
 *
 * Ensures `lease reap --force <urn>` reaps an active SQLite lease and bare
 * `--force` is rejected cleanly before any SQLite parameter binding happens.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

function seedSingleTaskPlan(repo: string): void {
  expect(run(repo, ["init", "force-test", "--title", "Force Test", "--json"]).status).toBe(0);
  expect(run(repo, ["wave", "add", "force-test", "--id", "W1", "--json"]).status).toBe(0);
  const addTask = run(repo, [
    "task",
    "add",
    "force-test",
    "--wave",
    "W1",
    "--code",
    "T01",
    "--title",
    "First",
    "--owner",
    "src/first.ts",
    "--verify",
    "node -e \"process.exit(0)\"",
    "--json",
  ]);
  expect(addTask.status, addTask.stderr).toBe(0);
}

describe("CLI lease reap --force flag", () => {
  const repos: string[] = [];

  afterEach(() => {
    for (const repo of repos) {
      try { rmSync(repo, { recursive: true, force: true }); } catch {}
    }
    repos.length = 0;
  });

  it("rejects bare --force with a clear error message", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-lease-reap-bare-force-"));
    repos.push(repo);
    initFixtureRepo(repo);
    seedSingleTaskPlan(repo);

    const bareForce = run(repo, ["lease", "reap", "--force", "--json"]);
    expect(bareForce.status).toBe(1);
    expect(bareForce.stderr).toContain("--force requires a <task-urn> value");
    expect(bareForce.stderr).not.toContain("Provided value cannot be bound");
  });

  it("accepts --force <urn> and actually releases the matching active lease", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-lease-reap-with-urn-"));
    repos.push(repo);
    initFixtureRepo(repo);
    seedSingleTaskPlan(repo);

    const claim = run(repo, ["claim", "T01", "--plan", "force-test", "--agent", "cli", "--session", "s1", "--json"]);
    expect(claim.status, claim.stderr).toBe(0);
    const claimResult = JSON.parse(claim.stdout) as { ok: boolean; lease?: { task_urn: string } };
    expect(claimResult.ok).toBe(true);
    const taskUrn = claimResult.lease!.task_urn;
    expect(taskUrn).toContain(":force-test:W1/T01");

    const beforeList = JSON.parse(run(repo, ["lease", "list", "--json"]).stdout) as { count: number };
    expect(beforeList.count).toBe(1);

    const reapForce = run(repo, ["lease", "reap", "--force", taskUrn, "--json"]);
    expect(reapForce.status, reapForce.stderr).toBe(0);
    const reapResult = JSON.parse(reapForce.stdout) as { ok: boolean; reaped: number; forced: string };
    expect(reapResult.ok).toBe(true);
    expect(reapResult.reaped).toBe(1);
    expect(reapResult.forced).toBe(taskUrn);

    const afterList = JSON.parse(run(repo, ["lease", "list", "--json"]).stdout) as { count: number };
    expect(afterList.count).toBe(0);
  });

  it("treats an unknown URN as a safe no-op (reaped 0, forced URN returned)", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-lease-reap-unknown-"));
    repos.push(repo);
    initFixtureRepo(repo);
    seedSingleTaskPlan(repo);

    const unknownUrn = "urn:mw:work:does:not:exist:W0/UNKNOWN";
    const reapForce = run(repo, ["lease", "reap", "--force", unknownUrn, "--json"]);
    expect(reapForce.status, reapForce.stderr).toBe(0);
    const result = JSON.parse(reapForce.stdout) as { ok: boolean; reaped: number; forced: string };
    expect(result.ok).toBe(true);
    expect(result.reaped).toBe(0);
    expect(result.forced).toBe(unknownUrn);
  });
});
