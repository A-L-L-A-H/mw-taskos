import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import { claimTaskLease } from "../src/runner/lease-manager.js";
import { reconcilePlan } from "../src/reconciliation/index.js";
import {
  annotateLeases,
  distinctRuntimes,
  distinctTiers,
  filterHeartbeats,
  filterLeases,
  formatLeaseTime,
  isLeaseStale,
  leaseTaskCode,
} from "../ui/src/components/operations-helpers.js";
import type { ActiveLeaseRow, HeartbeatRow } from "../ui/src/types.js";

// --- observatory-server.test.ts ---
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
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rm(root, { recursive: true, force: true });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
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
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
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
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: JSON.stringify({ force: true, taskUrn: "urn:mw:work:org/repo:obs-plan:W0/T01" }),
      });
      const reapJson = (await reapRes.json()) as { reaped: number };
      expect(reapJson.reaped).toBe(1);
    } finally {
      await srv.close();
    }
  });

  it("serves reconciliation as a JSON read-only report", async () => {
    const uiDistDir = join(__dirname, "..", "ui", "dist");
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0, uiDistDir });
    try {
      const missing = await fetch(`${srv.url}/api/reconciliation`);
      expect(missing.status).toBe(400);
      expect(missing.headers.get("content-type")).toContain("application/json");
      expect(await missing.json()).toEqual({ ok: false, error: "plan_id is required" });

      const reportRes = await fetch(`${srv.url}/api/reconciliation?plan_id=obs-plan&targets=local,taskos`);
      expect(reportRes.status).toBe(200);
      expect(reportRes.headers.get("content-type")).toContain("application/json");
      const report = (await reportRes.json()) as {
        schema_version: string;
        plan_id: string;
        targets: string[];
        clean: boolean;
        findings: Array<{ plane: string }>;
      };
      expect(report.schema_version).toBe("1.0.0");
      expect(report.plan_id).toBe("obs-plan");
      expect(report.targets).toEqual(["local", "taskos"]);
      expect(report.clean).toBe(true);
      expect(report.findings.some((finding) => finding.plane === "git_spec")).toBe(true);
      expect(report.findings.some((finding) => finding.plane === "taskos_v2")).toBe(true);

      const unknown = await fetch(`${srv.url}/api/reconciliation?plan_id=missing-plan`);
      expect(unknown.status).toBe(200);
      const unknownReport = (await unknown.json()) as {
        clean: boolean;
        summary: { unreadable: number };
      };
      expect(unknownReport.clean).toBe(false);
      expect(unknownReport.summary.unreadable).toBe(1);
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

// --- reconciliation.test.ts ---
const workspaceRoot = resolve(process.cwd(), "..");
const canonicalPlanId = "sovereign-empire-v5";
let repoRoot: string;

beforeAll(async () => {
  repoRoot = await mkdtemp(join(tmpdir(), "plan-taskos-reconcile-"));
  const planDir = join(repoRoot, ".plan", canonicalPlanId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  const task = {
    urn: `urn:mw:work:local/repo:${canonicalPlanId}:W0/R01`,
    code: "R01",
    kind: "task",
    title: "Reconcile sample task",
    lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ["src/a.ts"], owner_globs: [], invariants: [], do_not: [] },
    graph: { depends_on: [] },
    knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
    verification: {
      commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
      acceptance_criteria: ["exits zero"],
    },
    projections: { taskos_code: "R01" },
  };
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: canonicalPlanId,
      title: "Reconciliation fixture",
      repo: { org: "local", name: "repo", target_branch: "main" },
      adr_file: `.plan/${canonicalPlanId}/ADR-001-${canonicalPlanId}.md`,
      execution_policy: {
        max_attempts_per_task: 1,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: canonicalPlanId, orm_project_code: canonicalPlanId },
      waves: [{ id: "W0", title: "Wave 0", wave_file: `.plan/${canonicalPlanId}/waves/W0.json`, depends_on: [] }],
      documents: [],
    }),
    "utf8"
  );
  await writeFile(
    join(planDir, "waves", "W0.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: canonicalPlanId,
      wave_id: "W0",
      title: "Wave 0",
      tasks: [task],
    }),
    "utf8"
  );
  await writeFile(join(planDir, "specs", "W0.md"), "# Wave 0 Spec\n\n## R01\n\n- Verify: exits zero\n", "utf8");
  await writeFile(join(planDir, `ADR-001-${canonicalPlanId}.md`), "# ADR-001\n\n## Status\n\naccepted\n", "utf8");
});

afterAll(async () => {
  if (repoRoot) await rm(repoRoot, { recursive: true, force: true });
});

describe("reconciliation reader", () => {
  it("loads the canonical v5 bundle without mutation", async () => {
    const report = await reconcilePlan(repoRoot, canonicalPlanId, { targets: ["local"] });
    expect(report.schema_version).toBe("1.0.0");
    expect(report.plan_id).toBe(canonicalPlanId);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.plane).toBe("git_spec");
    expect(report.findings[0]?.status).toBe("in_sync");
    expect(report.clean).toBe(true);
  });

  it("reports canonical task projections deterministically", async () => {
    const report = await reconcilePlan(repoRoot, canonicalPlanId, { targets: ["taskos"] });
    expect(report.summary.in_sync).toBeGreaterThan(0);
    expect(report.clean).toBe(true);
    expect(report.findings.every((finding) => finding.safe_action === "none")).toBe(true);
  });

  it("returns an unreadable finding for an unknown plan", async () => {
    const report = await reconcilePlan(repoRoot, "does-not-exist", { targets: ["local"] });
    expect(report.summary.unreadable).toBe(1);
    expect(report.findings[0]?.needs_triage).toBe(true);
    expect(report.clean).toBe(false);
  });
});

// --- observatory-operations.test.ts ---
const LEASE: ActiveLeaseRow = {
  taskUrn: "urn:mw:work:local/repo:plan:W0/T01",
  agentRuntime: "claude",
  sessionId: "s-1",
  modelTier: "standard",
  acquiredAt: "2026-11-28T10:00:00.000Z",
  expiresAt: "2026-11-28T10:30:00.000Z",
  renewedAt: "2026-11-28T10:00:00.000Z",
};

function heartbeat(overrides: Partial<HeartbeatRow> = {}): HeartbeatRow {
  return {
    heartbeat_id: "hb-1",
    agent_runtime: "claude",
    session_id: "s-1",
    task_urn: "urn:mw:work:local/repo:plan:W0/T01",
    status: "working",
    note: "editing file",
    model_tier: "standard",
    recorded_at: "2026-11-28T10:05:00.000Z",
    ...overrides,
  };
}

describe("operations helpers", () => {
  it("marks a lease stale when expiresAt is before the snapshot time", () => {
    expect(isLeaseStale(LEASE, Date.parse("2026-11-28T10:31:00.000Z"))).toBe(true);
    expect(isLeaseStale(LEASE, Date.parse("2026-11-28T10:29:00.000Z"))).toBe(false);
  });

  it("annotates leases with status and parsed expiry", () => {
    const annotated = annotateLeases([LEASE], Date.parse("2026-11-28T10:31:00.000Z"));
    expect(annotated).toHaveLength(1);
    expect(annotated[0]?.status).toBe("stale");
    expect(annotated[0]?.expiresAtMs).toBe(Date.parse(LEASE.expiresAt));
  });

  it("filters leases by runtime, tier, task, and status", () => {
    const stale = annotateLeases([LEASE], Date.parse("2026-11-28T10:31:00.000Z"));
    expect(filterLeases(stale, { runtime: "claude", tier: "standard", task: "T01", status: "stale" })).toHaveLength(1);
    expect(filterLeases(stale, { runtime: "codex", tier: "all", task: "", status: "all" })).toHaveLength(0);
    expect(filterLeases(stale, { runtime: "all", tier: "fast", task: "", status: "all" })).toHaveLength(0);
    expect(filterLeases(stale, { runtime: "all", tier: "all", task: "", status: "active" })).toHaveLength(0);
  });

  it("filters heartbeats by task and runtime", () => {
    const rows = [heartbeat(), heartbeat({ heartbeat_id: "hb-2", agent_runtime: "codex", task_urn: "urn:x/T02" })];
    expect(filterHeartbeats(rows, "T01", "all")).toHaveLength(1);
    expect(filterHeartbeats(rows, "", "codex")).toHaveLength(1);
    expect(filterHeartbeats(rows, "missing", "all")).toHaveLength(0);
  });

  it("collects distinct runtime and tier values", () => {
    const runtimes = distinctRuntimes(
      [LEASE],
      [heartbeat({ agent_runtime: "codex" })],
      [{ id: "a", name: "opencode", processCount: 1 }]
    );
    expect(runtimes).toEqual(["claude", "codex", "opencode"]);
    expect(distinctTiers([LEASE])).toEqual(["standard"]);
  });

  it("formats lease time and extracts task code", () => {
    expect(formatLeaseTime(LEASE.expiresAt)).toBe("10:30:00Z");
    expect(formatLeaseTime("not-a-date")).toBe("not-a-date");
    expect(leaseTaskCode(LEASE.taskUrn)).toBe("T01");
  });
});
