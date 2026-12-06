import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openBrainStore } from "../src/brain/storage.js";
import {
  applyHumanEditsToBrain,
  buildPlanSyncPayload,
  computePlanSyncDiff,
  fetchOrmPlanSyncSnapshot,
  postPlanSync,
  type OrmPlanSyncPayload,
} from "../src/adapters/orm-http.adapter.js";
import { reconcilePlan } from "../src/reconciliation/index.js";
import type { LoadedPlanBundle } from "../src/core/types.js";

function makeSampleBundle(): LoadedPlanBundle {
  return {
    format: "plan/v1",
    source_path: ".plan/demo/manifest.json",
    manifest: {
      schema_version: "1.0.0",
      plan_id: "demo",
      title: "Demo Plan",
      adr_file: "docs/adr.md",
      repo: { org: "moonwitness", name: "demo", target_branch: "dev" },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          spec_file: "docs/w1.md",
          depends_on: [],
        },
      ],
      projections: { github_fold_mode: "wave" },
    },
    waves: [
      {
        wave_id: "W1",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/demo:demo:W1/T1",
            code: "T1",
            display_code: "T1",
            title: "First Task",
            lifecycle: {
              status: "todo",
              delivery_stage: "local",
              priority: "p1",
              model_tier: "fast",
              attempts: 0,
            },
            governance: {
              owner_files: ["src/a.ts"],
              owner_globs: [],
            },
            verification: {
              commands: [{ cmd: "bun test" }],
              acceptance_criteria: ["Passes unit tests"],
            },
            knowledge: {
              spec_files: ["docs/w1.md"],
            },
            projections: {
              evidence_ref: null,
              commit_sha: null,
              labels: ["backend"],
            },
            graph: {
              depends_on: [],
            },
          },
          {
            urn: "urn:mw:work:moonwitness/demo:demo:W1/T2",
            code: "T2",
            display_code: "T2",
            title: "Second Task",
            lifecycle: {
              status: "in_progress",
              delivery_stage: "local",
              priority: "p2",
              model_tier: "standard",
              attempts: 1,
            },
            governance: {
              owner_files: ["src/b.ts"],
              owner_globs: [],
            },
            verification: {
              commands: [{ cmd: "bun test" }],
              acceptance_criteria: ["Integrates with T1"],
            },
            knowledge: {
              spec_files: ["docs/w1.md"],
            },
            projections: {
              evidence_ref: null,
              commit_sha: null,
              labels: [],
            },
            graph: {
              depends_on: ["T1"],
            },
          },
        ],
      },
    ],
  } as unknown as LoadedPlanBundle;
}

async function createTempPlanRepo(initGit = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "mw-taskos-w2-"));
  await mkdir(join(dir, ".plan", "demo", "waves"), { recursive: true });
  await mkdir(join(dir, "docs", "roadmap"), { recursive: true });
  await writeFile(
    join(dir, ".plan", "demo", "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "demo",
        title: "Demo Plan",
        adr_file: "docs/adr.md",
        repo: { org: "moonwitness", name: "demo", target_branch: "dev" },
        waves: [{ id: "W1", title: "Wave 1", spec_file: "docs/w1.md", depends_on: [] }],
        projections: { github_fold_mode: "wave" },
      },
      null,
      2
    ),
    "utf8"
  );
  const waveJson = JSON.stringify(
    {
      wave_id: "W1",
      tasks: [
        {
          code: "T1",
          title: "First Task",
          status: "todo",
          priority: "p1",
          model_tier: "fast",
          owner_files: ["src/a.ts"],
          verify: ["bun test"],
          acceptance_criteria: ["Passes unit tests"],
          depends_on: [],
        },
        {
          code: "T2",
          title: "Second Task",
          status: "in_progress",
          priority: "p2",
          model_tier: "standard",
          owner_files: ["src/b.ts"],
          verify: ["bun test"],
          acceptance_criteria: ["Integrates with T1"],
          depends_on: ["T1"],
        },
      ],
    },
    null,
    2
  );
  await writeFile(join(dir, ".plan", "demo", "W1.json"), waveJson, "utf8");
  await writeFile(join(dir, ".plan", "demo", "waves", "W1.json"), waveJson, "utf8");
  await writeFile(
    join(dir, "docs", "roadmap", "plan.json"),
    JSON.stringify({ immutable: true }, null, 2),
    "utf8"
  );

  if (initGit) {
    execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  }
  return dir;
}

describe("W2.04 Bidirectional Split-Authority Sync Invariants", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("I6 Fixed-Point: apply -> pull -> apply produces empty diff and enforces CAS 409", async () => {
    const dir = await createTempPlanRepo(true);
    tempDirs.push(dir);
    const bundle = makeSampleBundle();
    const expected = buildPlanSyncPayload(bundle, { sync_origin: "git" });

    let serverSnapshot: OrmPlanSyncPayload | null = null;
    let serverRev = "";

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/api/projects/demo/plan-sync")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as OrmPlanSyncPayload;
        if (serverSnapshot && body.base_rev && body.base_rev !== serverRev) {
          return new Response(
            JSON.stringify({
              success: false,
              code: "SYNC_CONFLICT",
              error: `base_rev ${body.base_rev} != ${serverRev}`,
            }),
            { status: 409, headers: { "content-type": "application/json" } }
          );
        }
        serverRev = createHash("sha256").update(JSON.stringify(body.tasks)).digest("hex").slice(0, 16);
        serverSnapshot = { ...body, rev: serverRev, tombstones: [] };
        return new Response(
          JSON.stringify({ success: true, data: { project_id: 1, rev: serverRev } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (method === "GET" && url.endsWith("/api/projects/demo/plan-sync")) {
        if (!serverSnapshot) return new Response("Not found", { status: 404 });
        return new Response(JSON.stringify({ success: true, data: serverSnapshot }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    };

    // 1. Apply
    const apply1 = await postPlanSync(expected, { baseUrl: "http://127.0.0.1:4000/api", fetchFn: mockFetch });
    expect(apply1.ok).toBe(true);
    expect(apply1.status).toBe(200);

    // CAS 409 rejection with stale base_rev
    const staleApply = await postPlanSync(
      { ...expected, base_rev: "stale-rev-1234" },
      { baseUrl: "http://127.0.0.1:4000/api", fetchFn: mockFetch }
    );
    expect(staleApply.ok).toBe(false);
    expect(staleApply.status).toBe(409);
    expect(staleApply.body).toContain("SYNC_CONFLICT");

    // 2. Pull
    const pulled = await fetchOrmPlanSyncSnapshot("demo", {
      baseUrl: "http://127.0.0.1:4000/api",
      fetchFn: mockFetch,
    });
    expect(pulled).not.toBeNull();
    const store = await openBrainStore({ mode: "memory" });
    try {
      const pullRes = await applyHumanEditsToBrain(store, dir, "demo", pulled!);
      expect(pullRes.applied).toBe(true);
      expect(pullRes.git_files_written).toEqual([]);
      expect(pullRes.plan_meta_written).toBe(true);
    } finally {
      store.close();
    }

    // 3. Apply again -> diff must be empty (I6 Fixed-Point)
    const diffAfterRoundTrip = computePlanSyncDiff(expected, pulled);
    expect(diffAfterRoundTrip.clean).toBe(true);
    expect(diffAfterRoundTrip.added).toEqual([]);
    expect(diffAfterRoundTrip.changed).toEqual([]);
    expect(diffAfterRoundTrip.status_drift).toEqual([]);
    expect(diffAfterRoundTrip.tombstoned).toEqual([]);
  });

  it("I5 Tombstones & field-level reconcileOrmPresent diff", async () => {
    const dir = await createTempPlanRepo(false);
    tempDirs.push(dir);
    const bundle = makeSampleBundle();
    const expected = buildPlanSyncPayload(bundle);

    // Observed snapshot: T1 has title change + status drift, T2 is tombstoned
    const observed: OrmPlanSyncPayload = {
      ...expected,
      tasks: [
        {
          ...expected.tasks[0]!,
          title: "Renamed Title On ORM",
          status: "done",
          work_status: "done",
        },
      ],
      tombstones: [
        {
          kind: "task",
          code: expected.tasks[1]!.code,
          external_ref: expected.tasks[1]!.external_ref,
          deleted_at: "2026-12-06T00:00:00.000Z",
        },
      ],
    };

    const diff = computePlanSyncDiff(expected, observed);
    expect(diff.clean).toBe(false);
    expect(diff.changed).toContain("demo.T1");
    expect(diff.status_drift).toContain("demo.T1");
    expect(diff.tombstoned).toContain("demo.T2");

    const report = await reconcilePlan(dir, "demo", {
      targets: ["orm"],
      readers: { ormSnapshot: observed },
    });
    expect(report.clean).toBe(false);
    expect(report.findings.length).toBeGreaterThanOrEqual(2);
    expect(report.findings.some((f) => f.task_code === "demo.T1" && f.status === "changed")).toBe(true);
    expect(report.findings.some((f) => f.task_code === "demo.T2" && f.status === "conflict")).toBe(true);
  });

  it("I4: --pull never writes Git working tree or docs/roadmap/*.json when dirty", async () => {
    const dir = await createTempPlanRepo(true);
    tempDirs.push(dir);

    // Make Git working tree dirty
    await writeFile(join(dir, "dirty.txt"), "uncommitted change\n", "utf8");
    const roadmapBefore = await readFile(join(dir, "docs", "roadmap", "plan.json"), "utf8");

    const bundle = makeSampleBundle();
    const snapshot = buildPlanSyncPayload(bundle);
    const store = await openBrainStore({ mode: "memory" });
    try {
      const result = await applyHumanEditsToBrain(store, dir, "demo", snapshot);
      expect(result.applied).toBe(true);
      expect(result.git_dirty).toBe(true);
      expect(result.plan_meta_written).toBe(false);
      expect(result.git_files_written).toEqual([]);
      expect(existsSync(join(dir, ".plan", "orm-pull-meta.json"))).toBe(false);
    } finally {
      store.close();
    }

    const roadmapAfter = await readFile(join(dir, "docs", "roadmap", "plan.json"), "utf8");
    expect(roadmapAfter).toBe(roadmapBefore);
  });
});
