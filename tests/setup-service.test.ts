import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsLauncherVbs,
  resolveServiceSpec,
} from "../src/server/service-manager.js";
import { scanOsWorkspaces } from "../src/server/workspace-registry.js";

describe("setup, service manager & bounded workspace discovery", () => {
  let rootDir = "";

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), "taskos-setup-"));
    mkdirSync(join(rootDir, "alpha", ".git"), { recursive: true });
    mkdirSync(join(rootDir, "beta", ".plan", "demo"), { recursive: true });
    writeFileSync(join(rootDir, "beta", ".plan", "demo", "manifest.json"), '{"plan_id":"demo"}\n', "utf8");
  });

  afterEach(async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(rootDir, { recursive: true, force: true });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  });

  it("renders valid systemd user unit with Magpie environment defaults", () => {
    const unit = renderSystemdUnit(
      resolveServiceSpec({
        binOverride: "/usr/local/bin/plan-taskos",
        host: "127.0.0.1",
        port: 4550,
        repoRoot: "/srv/repo",
      })
    );
    expect(unit).toContain("[Unit]");
    expect(unit).toContain("[Service]");
    expect(unit).toContain("ExecStart=/usr/local/bin/plan-taskos serve --host 127.0.0.1 --port 4550 --repo /srv/repo");
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("Environment=TASKOS_AI_BASE_URL=http://127.0.0.1:3425/v1");
    expect(unit).toContain("Environment=TASKOS_AI_MODEL=group/never-stuck");
    expect(unit).toContain("WantedBy=default.target");
  });

  it("renders balanced silent Windows VBS launcher and macOS LaunchAgent plist", () => {
    const spec = resolveServiceSpec({
      binOverride: "C:\\Program Files\\TaskOS\\plan-taskos.exe",
      host: "127.0.0.1",
      port: 4551,
      repoRoot: "z:\\my repo",
    });
    const vbs = renderWindowsLauncherVbs(spec);
    expect(vbs).toContain('CreateObject("WScript.Shell")');
    expect(vbs).toContain('""C:\\Program Files\\TaskOS\\plan-taskos.exe""');
    expect(vbs).toContain("--daemon --if-not-running --host 127.0.0.1 --port 4551 --repo \"\"z:\\my repo\"\"");
    expect(vbs).toContain(", 0, False");

    const plist = renderLaunchdPlist(spec);
    expect(plist).toContain("<string>org.moonwitness.plan-taskos</string>");
    expect(plist).toContain("<key>RunAtLoad</key><true/>");
    expect(plist).toContain("<key>KeepAlive</key><true/>");
  });

  it("bounds scanOsWorkspaces cleanly and discovers .plan and .git folders fast", () => {
    const started = Date.now();
    const reg = scanOsWorkspaces({ roots: [rootDir], maxDirs: 20, maxTimeMs: 1000 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(reg.entries.some((e) => e.planIds.includes("demo"))).toBe(true);
    expect(reg.entries.some((e) => e.gitRepoCount >= 1)).toBe(true);
  });

  it("runs CLI service print-systemd, service status --json, and setup --dry-run --json", () => {
    const cliPath = join(process.cwd(), "dist", "cli.js");
    if (!existsSync(cliPath)) return;

    const unitRes = spawnSync(process.execPath, [cliPath, "service", "print-systemd", "--port", "4599"], {
      encoding: "utf8",
    });
    expect(unitRes.status).toBe(0);
    expect(unitRes.stdout).toContain("--port 4599");
    expect(unitRes.stdout).toContain("[Install]");

    const statusRes = spawnSync(process.execPath, [cliPath, "service", "status", "--json", "--port", "4599"], {
      encoding: "utf8",
    });
    expect(statusRes.status).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as { platform: string; url: string };
    expect(statusJson.url).toBe("http://127.0.0.1:4599");

    const setupRes = spawnSync(
      process.execPath,
      [cliPath, "setup", "--dry-run", "--json", "--port", "4599", "--repo", rootDir],
      { encoding: "utf8" }
    );
    expect(setupRes.status).toBe(0);
    const setupJson = JSON.parse(setupRes.stdout) as {
      ok: boolean;
      dryRun: boolean;
      service: { dryRun: boolean };
      observatory: { url: string };
    };
    expect(setupJson.ok).toBe(true);
    expect(setupJson.dryRun).toBe(true);
    expect(setupJson.service.dryRun).toBe(true);
    expect(setupJson.observatory.url).toBe("http://127.0.0.1:4599");
  });
});
