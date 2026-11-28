import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import { claimTaskLease } from "../src/runner/lease-manager.js";

describe("observatory server, heartbeat & lease CLI", () => {
  let root: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-obs-"));
    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    const planDir = join(root, ".plan", "obs-plan");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await mkdir(join(planDir, "specs"), { recursive: true });
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "obs-plan",
        title: "Observatory Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/obs-plan/ADR-001-obs-plan.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "obs-plan", orm_project_code: "obs-plan" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/obs-plan/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8"
    );
    await writeFile(join(planDir, "evidence-T01.md"), "proof evidence\n", "utf8");
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "obs-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:obs-plan:W0/T01",
            code: "T01",
            kind: "task",
            title: "Build dashboard tile",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
            projections: { taskos_code: "T01" },
          },
        ],
      }),
      "utf8"
    );
    const dbPath = join(root, ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });

  it("serves health, capabilities, snapshot, heartbeat & lease reap via HTTP", async () => {
    const uiDistDir = join(__dirname, "..", "ui", "dist");
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0, uiDistDir });
    try {
      const htmlRes = await fetch(`${srv.url}/`);
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("content-security-policy")).toContain("default-src 'self'");
      const html = await htmlRes.text();
      expect(html).not.toContain("fonts.googleapis.com");

      const capRes = await fetch(`${srv.url}/.well-known/mw-capabilities`);
      expect(capRes.status).toBe(200);
      const cap = (await capRes.json()) as { service: string; capabilities: string[] };
      expect(cap.service).toBe("mw-taskos");
      expect(cap.capabilities).toContain("auto-discovery-radar");

      await claimTaskLease(store, {
        taskUrn: "urn:mw:work:org/repo:obs-plan:W0/T01",
        agentRuntime: "opencode",
        sessionId: "s-op",
        repoRoot: root,
      });

      const hbRes = await fetch(`${srv.url}/api/heartbeat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentRuntime: "opencode",
          sessionId: "s-op",
          taskUrn: "urn:mw:work:org/repo:obs-plan:W0/T01",
          status: "working",
          note: "editing src/a.ts",
        }),
      });
      expect(hbRes.status).toBe(200);

      const snapRes = await fetch(`${srv.url}/api/snapshot`);
      const snap = (await snapRes.json()) as {
        plans: Array<{ planId: string; total: number }>;
        health: { readyTasks: number; proofCount: number };
        nextAction: { kind: string };
        artifacts: Array<{ path: string; planId?: string; taskCode?: string; sha256: string }>;
        timeline: Array<{ kind: string }>;
        leases: unknown[];
        heartbeats: Array<{ agent_runtime: string; note: string }>;
        services: unknown[];
      };
      expect(snap.plans[0]?.planId).toBe("obs-plan");
      expect(snap.leases.length).toBe(1);
      expect(snap.heartbeats[0]?.agent_runtime).toBe("opencode");
      expect(snap.services.length).toBeGreaterThan(0);

      const reapRes = await fetch(`${srv.url}/api/leases/reap`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force: true, taskUrn: "urn:mw:work:org/repo:obs-plan:W0/T01" }),
      });
      const reapJson = (await reapRes.json()) as { reaped: number };
      expect(reapJson.reaped).toBe(1);
    } finally {
      await srv.close();
    }
  });

  it("runs heartbeat, lease list & watch --once cleanly via CLI", () => {
    const cliPath = join(__dirname, "..", "dist", "cli.js");
    const hb = spawnSync(
      process.execPath,
      [cliPath, "heartbeat", "T01", "--agent", "codex", "--status", "working", "--repo", root, "--json"],
      { encoding: "utf8", windowsHide: true }
    );
    expect(hb.status).toBe(0);
    expect(JSON.parse(hb.stdout).heartbeat.agent_runtime).toBe("codex");

    const watch = spawnSync(
      process.execPath,
      [cliPath, "watch", "obs-plan", "--once", "--repo", root, "--json"],
      { encoding: "utf8", windowsHide: true }
    );
    expect(watch.status).toBe(0);
    expect(JSON.parse(watch.stdout).heartbeats[0].agent_runtime).toBe("codex");
  });
});
