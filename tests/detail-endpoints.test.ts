import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";

describe("detail endpoints: proofs, graph, impact, memory pitfalls", () => {
  let root: string;
  let store: BrainStorageDriver;
  let srv: Awaited<ReturnType<typeof startObservatoryServer>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-detail-"));
    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    const planDir = join(root, ".plan", "detail-plan");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await mkdir(join(planDir, "specs"), { recursive: true });
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "detail-plan",
        title: "Detail Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/detail-plan/ADR-001-detail-plan.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "detail-plan", orm_project_code: "detail-plan" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/detail-plan/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8"
    );
    await writeFile(join(planDir, "evidence-T01.md"), "proof evidence\n", "utf8");
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "detail-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:detail-plan:W0/T01",
            code: "T01",
            kind: "task",
            title: "Build dashboard tile",
            lifecycle: { status: "done", delivery_stage: "verified_dev", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
            projections: { taskos_code: "T01" },
          },
          {
            urn: "urn:mw:work:org/repo:detail-plan:W0/T02",
            code: "T02",
            kind: "task",
            title: "Add API endpoint",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "standard", attempts: 0 },
            governance: { owner_files: ["src/b.ts"] },
            graph: { depends_on: ["T01"] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
            projections: { taskos_code: "T02" },
          },
        ],
      }),
      "utf8"
    );
    const dbPath = join(root, ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);

    const uiDistDir = join(__dirname, "..", "ui", "dist");
    srv = await startObservatoryServer({ repoRoot: root, store, port: 0, uiDistDir });
  });

  afterEach(async () => {
    await srv.close();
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

  it("GET /api/proofs returns 200 for valid plan_id and 400 when missing", async () => {
    const okRes = await fetch(`${srv.url}/api/proofs?plan_id=detail-plan`);
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      planId: string;
      proofs: unknown[];
      verification: { valid: boolean; merkleRoot: string };
      counts: { total: number };
    };
    expect(okJson.planId).toBe("detail-plan");
    expect(okJson.verification).toBeDefined();
    expect(okJson.counts.total).toBeGreaterThanOrEqual(0);

    const missing = await fetch(`${srv.url}/api/proofs`);
    expect(missing.status).toBe(400);
    expect((await missing.json())).toEqual({ ok: false, error: "plan_id is required" });
  });

  it("GET /api/proofs with task_code filters proofs", async () => {
    const res = await fetch(`${srv.url}/api/proofs?plan_id=detail-plan&task_code=T01`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { taskCode: string | null; counts: { filtered: number } };
    expect(json.taskCode).toBe("T01");
    expect(json.counts.filtered).toBeGreaterThanOrEqual(0);
  });

  it("GET /api/graph returns 200 for valid plan_id with subgraph and 400 when missing", async () => {
    const okRes = await fetch(`${srv.url}/api/graph?plan_id=detail-plan`);
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      planId: string;
      nodes: unknown[];
      edges: unknown[];
      cycles: string[][];
      criticalPathIds: string[];
    };
    expect(okJson.planId).toBe("detail-plan");
    expect(Array.isArray(okJson.nodes)).toBe(true);
    expect(Array.isArray(okJson.edges)).toBe(true);
    expect(Array.isArray(okJson.cycles)).toBe(true);
    expect(Array.isArray(okJson.criticalPathIds)).toBe(true);

    const missing = await fetch(`${srv.url}/api/graph`);
    expect(missing.status).toBe(400);
    expect((await missing.json())).toEqual({ ok: false, error: "plan_id is required" });
  });

  it("GET /api/graph with center_urn and max_hops returns focused subgraph", async () => {
    const url =
      `${srv.url}/api/graph?plan_id=detail-plan` +
      `&center_urn=urn:mw:work:org/repo:detail-plan:W0/T01&max_hops=1`;
    const res = await fetch(url);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { centerUrn: string; maxHops: number };
    expect(json.centerUrn).toBe("urn:mw:work:org/repo:detail-plan:W0/T01");
    expect(json.maxHops).toBe(1);
  });

  it("GET /api/impact returns 200 for valid target and 400 when missing", async () => {
    const okRes = await fetch(`${srv.url}/api/impact?target=T01`);
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      target: string;
      upstream: string[];
      downstream: unknown[];
      totalAffected: number;
    };
    expect(okJson.target).toBe("T01");
    expect(Array.isArray(okJson.upstream)).toBe(true);
    expect(Array.isArray(okJson.downstream)).toBe(true);
    expect(typeof okJson.totalAffected).toBe("number");

    const missing = await fetch(`${srv.url}/api/impact`);
    expect(missing.status).toBe(400);
    expect((await missing.json())).toEqual({ ok: false, error: "target is required (task code, urn, or file path)" });
  });

  it("GET /api/impact with max_depth returns depth-limited results", async () => {
    const res = await fetch(`${srv.url}/api/impact?target=T02&max_depth=2`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { maxDepth: number; downstream: Array<{ code: string; depth: number }> };
    expect(json.maxDepth).toBe(2);
    for (const d of json.downstream) {
      expect(d.depth).toBeLessThanOrEqual(2);
    }
  });

  it("GET /api/memory/pitfalls returns 200 for valid task_urn and does not increment access_count", async () => {
    // First call
    const res1 = await fetch(`${srv.url}/api/memory/pitfalls?task_urn=urn:mw:work:org/repo:detail-plan:W0/T01`);
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as { taskUrn: string; episodes: unknown[]; count: number };
    expect(json1.taskUrn).toBe("urn:mw:work:org/repo:detail-plan:W0/T01");
    expect(Array.isArray(json1.episodes)).toBe(true);

    // Second call should return same count (no access_count increment)
    const res2 = await fetch(`${srv.url}/api/memory/pitfalls?task_urn=urn:mw:work:org/repo:detail-plan:W0/T01`);
    expect(res2.status).toBe(200);
    const json2 = (await res2.json()) as { count: number };
    expect(json2.count).toBe(json1.count);

    // Also test with paths param
    const res3 = await fetch(`${srv.url}/api/memory/pitfalls?paths=src/a.ts`);
    expect(res3.status).toBe(200);
    const json3 = (await res3.json()) as { paths: string[] };
    expect(json3.paths).toContain("src/a.ts");
  });

  it("GET /.well-known/mw-capabilities lists the four detail endpoints", async () => {
    const capRes = await fetch(`${srv.url}/.well-known/mw-capabilities`);
    expect(capRes.status).toBe(200);
    const cap = (await capRes.json()) as { endpoints: string[] };
    expect(cap.endpoints).toContain("/api/proofs");
    expect(cap.endpoints).toContain("/api/graph");
    expect(cap.endpoints).toContain("/api/impact");
    expect(cap.endpoints).toContain("/api/memory/pitfalls");
  });

  it("detail endpoints add no SQLite writes (read-only verification)", async () => {
    // Get initial proof count
    const snapBefore = await fetch(`${srv.url}/api/snapshot`);
    const snapJsonBefore = (await snapBefore.json()) as { proofs: Array<{ plan_id: string }> };
    const proofCountBefore = snapJsonBefore.proofs.filter((p) => p.plan_id === "detail-plan").length;

    // Call all four detail endpoints
    await fetch(`${srv.url}/api/proofs?plan_id=detail-plan`);
    await fetch(`${srv.url}/api/graph?plan_id=detail-plan`);
    await fetch(`${srv.url}/api/impact?target=T01`);
    await fetch(`${srv.url}/api/memory/pitfalls?task_urn=urn:mw:work:org/repo:detail-plan:W0/T01`);

    // Get snapshot after
    const snapAfter = await fetch(`${srv.url}/api/snapshot`);
    const snapJsonAfter = (await snapAfter.json()) as { proofs: Array<{ plan_id: string }> };
    const proofCountAfter = snapJsonAfter.proofs.filter((p) => p.plan_id === "detail-plan").length;

    // Proof count should be unchanged (no writes to proof_ledger)
    expect(proofCountAfter).toBe(proofCountBefore);
  });
});