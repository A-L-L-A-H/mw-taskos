/**
 * Focused coverage for doctor/setup/notify CLI commands (no real network side effects).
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
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
