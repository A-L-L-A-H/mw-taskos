/**
 * Focused coverage for doctor/setup/notify CLI commands (no real network side effects).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

describe("CLI operational commands", () => {
  it("doctor reports brain/proof/lease checks as JSON", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-doctor-"));
    try {
      initFixtureRepo(repo);
      const result = run(repo, ["doctor", "--json"]);
      expect(result.status).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report.ok).toBe(true);
      expect(report.checks.map((check: { name: string }) => check.name)).toContain("brain:integrity");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("setup --dry-run --no-service reports no writes and skips daemon startup", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-setup-"));
    try {
      initFixtureRepo(repo);
      const result = run(repo, ["setup", "--dry-run", "--no-service", "--json"]);
      expect(result.status).toBe(0);
      const summary = JSON.parse(result.stdout);
      expect(summary.dryRun).toBe(true);
      expect(summary.service.mechanism).toBe("skipped");
      expect(summary.observatory.ok).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("notify requires a message before attempting WhatsApp transport", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-notify-"));
    try {
      initFixtureRepo(repo);
      const result = run(repo, ["notify", "--phone", "628111", "--to", "628111@s.whatsapp.net"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("--message <text> is required");

      const missingTarget = run(repo, ["notify", "--message", "hello"], {
        TASKOS_WHATSAPP_PHONE: "",
        TASKOS_WHATSAPP_TO: "",
      });
      expect(missingTarget.status).toBe(1);
      expect(missingTarget.stderr).toContain("--phone and --to are required");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("heartbeat, lease list/reap, watch --once, and verify-workspace work against a real plan", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-ops-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, ["init", "ops-demo", "--title", "Ops Demo", "--json"]).status).toBe(0);
      expect(run(repo, ["wave", "add", "ops-demo", "--id", "W1", "--json"]).status).toBe(0);
      expect(
        run(repo, [
          "task",
          "add",
          "ops-demo",
          "--wave",
          "W1",
          "--code",
          "T01",
          "--title",
          "Verify op",
          "--owner",
          "src/op.ts",
          "--verify",
          "node -e \"process.exit(0)\"",
          "--json",
        ]).status,
      ).toBe(0);

      const hb = run(repo, [
        "heartbeat",
        "T01",
        "--agent",
        "w6-coverage",
        "--status",
        "working",
        "--note",
        "running tests",
        "--json",
      ]);
      expect(hb.status).toBe(0);
      const hbJson = JSON.parse(hb.stdout) as { ok: boolean; heartbeat: { agent_runtime: string; task_urn: string } };
      expect(hbJson.ok).toBe(true);
      expect(hbJson.heartbeat.agent_runtime).toBe("w6-coverage");
      expect(hbJson.heartbeat.task_urn).toContain("T01");

      const leaseList = run(repo, ["lease", "list", "--json"]);
      expect(leaseList.status).toBe(0);
      expect(JSON.parse(leaseList.stdout).count).toBe(0);

      const leaseReap = run(repo, ["lease", "reap", "--force", hbJson.heartbeat.task_urn, "--json"]);
      expect(leaseReap.status).toBe(0);
      expect(JSON.parse(leaseReap.stdout).ok).toBe(true);

      const watch = run(repo, ["watch", "ops-demo", "--once", "--json"]);
      expect(watch.status).toBe(0);
      const snap = JSON.parse(watch.stdout) as { plan_id: string; total: number; heartbeats: Array<{ agent_runtime: string }> };
      expect(snap.plan_id).toBe("ops-demo");
      expect(snap.total).toBe(1);
      expect(snap.heartbeats.some((h) => h.agent_runtime === "w6-coverage")).toBe(true);

      writeFileSync(
        join(repo, "workspace.json"),
        JSON.stringify({ repositories: [], ports: {} }, null, 2),
        "utf8",
      );
      const verifyWs = run(repo, ["verify-workspace", "ops-demo", "--json"]);
      // The bare fixture repo has no CI templates, so the composite verifier reports
      // those as errors (exit 1) while the plan checks for ops-demo still pass.
      expect(verifyWs.status).toBe(1);
      const vws = JSON.parse(verifyWs.stdout) as {
        ok: boolean;
        checks: Array<{ name: string; ok: boolean }>;
        summary: { passed: number; failed: number };
      };
      const planChecks = vws.checks.filter((c) => c.name.startsWith("plan:ops-demo:"));
      expect(planChecks.length).toBeGreaterThanOrEqual(3);
      expect(planChecks.every((c) => c.ok)).toBe(true);
      expect(vws.summary.passed).toBeGreaterThan(0);
      expect(vws.summary.failed).toBeGreaterThan(0);
      expect(vws.ok).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("setup --uninstall --dry-run, service print-systemd/status, and sync --target orm --check work offline", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-sync-orm-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, ["init", "sync-demo", "--title", "Sync Demo", "--json"]).status).toBe(0);

      const uninstall = run(repo, ["setup", "--uninstall", "--dry-run", "--json"]);
      expect(uninstall.status).toBe(0);
      expect(JSON.parse(uninstall.stdout).uninstalled).toBe(true);

      const systemd = run(repo, ["service", "print-systemd"]);
      expect(systemd.status).toBe(0);
      expect(systemd.stdout).toContain("[Unit]");

      const svcStatus = run(repo, ["service", "status", "--json"]);
      expect(svcStatus.status).toBe(0);
      expect(JSON.parse(svcStatus.stdout)).toHaveProperty("url");

      const ormCheck = run(repo, ["sync", "--target", "orm", "--check", "--json"], {
        MW_API_URL: "",
        MW_API_TOKEN: "",
      });
      expect(ormCheck.status).toBe(0);
      const ormParsed = JSON.parse(ormCheck.stdout) as {
        target: string;
        check: boolean;
        diff: { content_hash: string };
      };
      expect(ormParsed.target).toBe("orm");
      expect(ormParsed.check).toBe(true);
      expect(ormParsed.diff.content_hash).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
