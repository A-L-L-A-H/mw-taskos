import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrainStore, InMemoryBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import {
  recordEpisode,
  recallPitfallsForPaths,
  runNonRemSleepConsolidation,
} from "../src/brain/episodic-memory.js";
import { completeMicroTask, recordMicroTaskFailure } from "../src/runner/proof-runner.js";
import { compileCognitiveMicroBrief } from "../src/runner/brief-compiler.js";
import { renderMicroBrief } from "../src/runner/brief-renderer.js";
import { loadSpecSections, validateSpecParity } from "../src/core/spec-parity-validation.js";
import { discoverPlans } from "../src/core/loader.js";
import type { PlanTaskIR } from "../src/core/types.js";
import type { PlanLifecycleEvent } from "../src/adapters/telemetry.adapter.js";
import { DEFAULT_AUTH_DIR } from "../src/adapters/whatsapp.adapter.js";
import { defaultWhatsAppAuthDir } from "../src/sync/config.js";
import { buildLanes, laneOf } from "../ui/src/lib/flowLanes.js";
import type { ObservatoryTaskRow } from "../ui/src/types.js";

async function seedProofPlan(
  repoRoot: string,
  options: {
    readonly escalationChain?: readonly string[];
    readonly defaultTier?: string;
    readonly maxAttempts?: number;
    readonly taskTier?: string;
    readonly attempts?: number;
  } = {}
): Promise<void> {
  const planDir = join(repoRoot, ".plan", "w1-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });

  await writeFile(join(planDir, "specs", "W1.md"), "# W1\n\n## T01\nRun task.\n", "utf8");
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "w1-plan",
        title: "W1 Plan",
        repo: { org: "moonwitness", name: "test-repo", target_branch: "main" },
        adr_file: ".plan/w1-plan/ADR-001.md",
        execution_policy: {
          max_attempts_per_task: options.maxAttempts ?? 4,
          default_model_tier: options.defaultTier ?? "fast",
          escalation_chain: options.escalationChain ?? ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "w1-plan", orm_project_code: "W1" },
        waves: [
          {
            id: "W1",
            title: "Wave 1",
            wave_file: "waves/W1.json",
            spec_file: "specs/W1.md",
            depends_on: [],
          },
        ],
        documents: [],
      },
      null,
      2
    ),
    "utf8"
  );

  await writeFile(
    join(planDir, "waves", "W1.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "w1-plan",
        wave_id: "W1",
        title: "Wave 1",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test-repo:w1-plan:W1/T01",
            code: "T01",
            kind: "task",
            title: "Core Task",
            lifecycle: {
              status: "in_progress",
              delivery_stage: "local",
              model_tier: options.taskTier ?? "flash",
              attempts: options.attempts ?? 0,
            },
            governance: {
              owner_files: ["src/core/target.ts", "src/core/helper.ts"],
            },
            graph: { depends_on: [] },
            knowledge: { spec_files: ["specs/W1.md#T01"] },
            verification: {
              commands: [{ cmd: "echo fail", expected_exit_code: 0 }],
              acceptance_criteria: ["Passes check"],
            },
            projections: { taskos_code: "T01" },
          },
        ],
      },
      null,
      2
    ),
    "utf8"
  );
}

describe("W1.06 + W1.07 core & brain fixes", () => {
  const tempDirs: string[] = [];
  const stores: BrainStorageDriver[] = [];

  afterEach(async () => {
    while (stores.length > 0) {
      stores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it("normalizes legacy tiers against canonical escalation_chain, emits lifecycle events, and auto-blocks on human", async () => {
    const repoRoot = await makeTempDir("taskos-w1-proof-");
    const dbDir = await makeTempDir("taskos-w1-proof-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    await seedProofPlan(repoRoot, {
      escalationChain: ["fast", "standard", "deep", "human"],
      maxAttempts: 5,
      taskTier: "flash",
      attempts: 0,
    });
    await reindexBrainFromRepo(store, repoRoot);

    const emitted: PlanLifecycleEvent[] = [];
    const failRunner = () => Promise.resolve({ stdout: "", stderr: "boom", exitCode: 1 });
    const cleanGit = () => Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });

    // Legacy "flash" normalizes to "fast" -> escalates to "standard" and emits task.retry_escalated
    const step1 = await completeMicroTask(store, repoRoot, "w1-plan", "T01", {
      sessionId: "s-1",
      agentRuntime: "test",
      modelTier: "flash",
      requireCleanScope: true,
      baselineDirtyFiles: [],
      gitRunner: cleanGit,
      commandRunner: failRunner,
      telemetrySink: (ev) => emitted.push(ev),
    });

    expect(step1.ok).toBe(false);
    expect(step1.blocked).toBeFalsy();
    expect(step1.nextModelTier).toBe("standard");
    expect(step1.attempts).toBe(1);
    expect(step1.lifecycleEvent?.name).toBe("task.retry_escalated");
    expect(step1.lifecycleEvent?.modelTier).toBe("standard");
    expect(emitted.map((e) => e.name)).toContain("task.retry_escalated");

    // Legacy "argon" normalizes to "deep" -> nextTier is "human" -> auto-blocks even before maxAttempts=5
    const step2 = await completeMicroTask(store, repoRoot, "w1-plan", "T01", {
      sessionId: "s-2",
      agentRuntime: "test",
      modelTier: "argon",
      requireCleanScope: true,
      baselineDirtyFiles: [],
      gitRunner: cleanGit,
      commandRunner: failRunner,
      telemetrySink: (ev) => emitted.push(ev),
    });

    expect(step2.ok).toBe(false);
    expect(step2.blocked).toBe(true);
    expect(step2.nextModelTier).toBe("human");
    expect(step2.attempts).toBe(2);
    expect(step2.lifecycleEvent?.name).toBe("task.blocked");
    expect(emitted.map((e) => e.name)).toContain("task.blocked");

    const waveJson = JSON.parse(
      await readFile(join(repoRoot, ".plan", "w1-plan", "waves", "W1.json"), "utf8")
    ) as { tasks: { lifecycle: { status: string; model_tier: string; attempts: number } }[] };
    expect(waveJson.tasks[0]?.lifecycle.status).toBe("blocked");
    expect(waveJson.tasks[0]?.lifecycle.model_tier).toBe("human");
    expect(waveJson.tasks[0]?.lifecycle.attempts).toBe(2);
  });

  it("recordMicroTaskFailure increments attempts, escalates/blocks, and records actual owner_files", async () => {
    const repoRoot = await makeTempDir("taskos-w1-manual-fail-");
    const dbDir = await makeTempDir("taskos-w1-manual-fail-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    await seedProofPlan(repoRoot, {
      escalationChain: ["fast", "standard", "human"],
      maxAttempts: 4,
      taskTier: "flash",
      attempts: 0,
    });
    await reindexBrainFromRepo(store, repoRoot);

    const r1 = await recordMicroTaskFailure(store, repoRoot, "w1-plan", "T01", {
      taskCode: "T01",
      planId: "w1-plan",
      verifyResults: [],
      scopeCheck: { ok: false, ownedChanged: [], outOfScopeFiles: [] },
      attemptNumber: 1,
      reason: "manual test failure 1",
    });

    expect(r1.blocked).toBe(false);
    expect(r1.attempts).toBe(1);
    expect(r1.nextModelTier).toBe("standard");
    expect(r1.lifecycleEvent?.name).toBe("task.retry_escalated");

    const epRows = store.all<{ owner_files: string }>(
      "SELECT owner_files FROM episodic_memory WHERE plan_id = ?;",
      "w1-plan"
    );
    expect(epRows.length).toBe(1);
    expect(JSON.parse(epRows[0].owner_files)).toEqual(["src/core/target.ts", "src/core/helper.ts"]);

    // Second manual failure steps standard -> human and auto-blocks
    const r2 = await recordMicroTaskFailure(store, repoRoot, "w1-plan", "T01", {
      taskCode: "T01",
      planId: "w1-plan",
      verifyResults: [],
      scopeCheck: { ok: false, ownedChanged: [], outOfScopeFiles: [] },
      attemptNumber: 2,
      reason: "manual test failure 2",
    });

    expect(r2.blocked).toBe(true);
    expect(r2.attempts).toBe(2);
    expect(r2.nextModelTier).toBe("human");
    expect(r2.lifecycleEvent?.name).toBe("task.blocked");
  });

  it("brief-compiler supports roadmap/v2 detailFile + nested ###/#### subheadings and brief-renderer preserves verify/AC/pitfalls", async () => {
    const repoRoot = await makeTempDir("taskos-w1-roadmap-brief-");
    const dbDir = await makeTempDir("taskos-w1-roadmap-brief-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    await mkdir(join(repoRoot, "docs", "roadmap", "milestones"), { recursive: true });
    await writeFile(join(repoRoot, "ROADMAP.md"), "- [ ] M0.01 Core baseline\n- [ ] M0.02 Next\n", "utf8");
    const longBody = "Detail line for M0.01 baseline execution.\n".repeat(80);
    await writeFile(
      join(repoRoot, "docs", "roadmap", "00-baseline.md"),
      [
        "# M0 Spec",
        "",
        "## M0.01 — Core baseline",
        "Primary summary.",
        "",
        "### Langkah pelaksanaan",
        longBody,
        "",
        "#### Nested sub-step",
        "Must stay inside M0.01 excerpt.",
        "",
        "### Verifikasi dan syarat selesai",
        "Verify line inside M0.01.",
        "",
        "## M0.02 — Next",
        "Should NOT leak into M0.01.",
        "",
      ].join("\n"),
      "utf8"
    );
    await writeFile(
      join(repoRoot, "docs", "roadmap", "milestones", "M0.json"),
      JSON.stringify({
        milestone: "M0",
        tasks: [
          {
            id: "M0.01",
            title: "Core baseline",
            milestone: "M0",
            dependsOn: [],
            owner_files: ["src/baseline.ts"],
            detailFile: "docs/roadmap/00-baseline.md",
            verify_commands: ["npx vitest run tests/core-brain-w1.test.ts"],
            acceptance_criteria: ["All M0.01 baseline assertions pass"],
          },
        ],
      }),
      "utf8"
    );
    await writeFile(
      join(repoRoot, "docs", "roadmap", "tasks.json"),
      JSON.stringify({
        schemaVersion: 2,
        schema_version: "2.0.0",
        plan_id: "roadmap",
        title: "Roadmap",
        repo: { org: "moonwitness", name: "mw-taskos", target_branch: "dev" },
        milestones: [
          {
            id: "M0",
            title: "M0 Baseline",
            file: "docs/roadmap/milestones/M0.json",
            depends_on: [],
          },
        ],
      }),
      "utf8"
    );

    await recordEpisode(store, repoRoot, {
      summary: "Critical pitfall on baseline.ts",
      kind: "pitfall",
      failure_pattern: "verify_failed",
      owner_files: ["src/baseline.ts"],
    });
    await reindexBrainFromRepo(store, repoRoot);

    const bundles = await discoverPlans(repoRoot);
    const roadmap = bundles.find((b) => b.manifest.plan_id === "roadmap");
    expect(roadmap).toBeDefined();

    const brief = compileCognitiveMicroBrief(store, roadmap!, "M0_01", {
      repoRoot,
      maxChars: 1200,
    });

    expect(brief.spec.exactSpecExcerpt).toContain("### Langkah pelaksanaan");
    expect(brief.spec.exactSpecExcerpt).toContain("#### Nested sub-step");
    expect(brief.spec.exactSpecExcerpt).toContain("Must stay inside M0.01 excerpt.");
    expect(brief.spec.exactSpecExcerpt).toContain("### Verifikasi dan syarat selesai");
    expect(brief.spec.exactSpecExcerpt).not.toContain("Should NOT leak into M0.01.");

    expect(brief.truncated).toBe(true);
    expect(brief.renderedMarkdown.length).toBeLessThanOrEqual(1200);
    expect(brief.renderedMarkdown).toContain("npx vitest run tests/core-brain-w1.test.ts");
    expect(brief.renderedMarkdown).toContain("All M0.01 baseline assertions pass");
    expect(brief.renderedMarkdown).toContain("Critical pitfall on baseline.ts");

    const tightRender = renderMicroBrief(
      {
        identity: brief.identity,
        scope: brief.scope,
        spec: { ...brief.spec, exactSpecExcerpt: "X".repeat(5000) },
        cognitiveContext: brief.cognitiveContext,
      },
      900
    );
    expect(tightRender.truncated).toBe(true);
    expect(tightRender.markdown.length).toBeLessThanOrEqual(900);
    expect(tightRender.markdown).toContain("npx vitest run tests/core-brain-w1.test.ts");
    expect(tightRender.markdown).toContain("All M0.01 baseline assertions pass");
    expect(tightRender.markdown).toContain("Critical pitfall on baseline.ts");
  });

  it("spec-parity-validation recognizes roadmap/v2 task codes (M0.01, M14.01, M14_01, K0-001, K4-1, P1-01)", async () => {
    const repoRoot = await makeTempDir("taskos-w1-spec-parity-");
    await mkdir(join(repoRoot, "specs"), { recursive: true });
    await writeFile(
      join(repoRoot, "specs", "roadmap.md"),
      [
        "# Spec",
        "## M0.01 — First",
        "## [x] M14.01 — Fourteenth",
        "## M14_01 — Underscored",
        "## K0-001 — Kernel",
        "## K4-1 — Short Kernel",
        "### P1-01 — Phase Subheading",
      ].join("\n"),
      "utf8"
    );

    const sections = await loadSpecSections(repoRoot, "specs/roadmap.md");
    expect(sections.map((s) => s.heading)).toEqual([
      "M0.01",
      "M14.01",
      "M14_01",
      "K0-001",
      "K4-1",
      "P1-01",
    ]);

    const makeTask = (code: string, specRef: string): PlanTaskIR => ({
      urn: `urn:mw:work:moonwitness/repo:plan:W1/${code.replace(/[.-]/g, "_")}`,
      code: code.replace(/[.-]/g, "_"),
      display_code: code,
      kind: "task",
      title: code,
      lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
      governance: { owner_files: ["src/a.ts"] },
      graph: { depends_on: [] },
      knowledge: { spec_files: [specRef] },
      verification: { commands: [{ cmd: "echo ok" }], acceptance_criteria: ["ok"] },
      projections: {},
    });

    for (const id of ["M0.01", "M14.01", "M14_01", "K0-001", "K4-1", "P1-01"]) {
      const issues = await validateSpecParity(repoRoot, makeTask(id, `specs/roadmap.md#${id}`), "W1");
      expect(issues).toEqual([]);
    }

    const missing = await validateSpecParity(
      repoRoot,
      makeTask("M99.01", "specs/roadmap.md#M99.01"),
      "W1"
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]?.code).toBe("MISSING_SPEC_SECTION");
  });

  it("whatsapp adapter uses defaultWhatsAppAuthDir() (~/.plan-taskos/whatsapp_auth)", () => {
    expect(DEFAULT_AUTH_DIR).toBe(defaultWhatsAppAuthDir());
    expect(DEFAULT_AUTH_DIR).toMatch(/\.plan-taskos[\\/]whatsapp_auth$/);
  });

  it("flowLanes routes blocked, backlog/pending, and in_progress tasks to dedicated lanes", () => {
    const mkRow = (code: string, status: string, ready = false): ObservatoryTaskRow => ({
      code,
      urn: `urn:mw:work:demo:p:W1/${code}`,
      planId: "p",
      waveId: "W1",
      title: code,
      status,
      tier: "fast",
      risk: "R1",
      attempts: 0,
      ownerFiles: [],
      dependsOn: [],
      ready,
      kind: "task",
      deliveryStage: "local",
      ownerGlobs: [],
      invariants: [],
      doNot: [],
      verifyCommands: [],
      acceptanceCriteria: [],
      depth: 0,
      onCriticalPath: false,
    });

    expect(laneOf(mkRow("T1", "blocked", false))).toBe("blocked");
    expect(laneOf(mkRow("T2", "backlog", false))).toBe("backlog");
    expect(laneOf(mkRow("T3", "pending", false))).toBe("backlog");
    expect(laneOf(mkRow("T4", "todo", false))).toBe("backlog");
    expect(laneOf(mkRow("T5", "todo", true))).toBe("ready");
    expect(laneOf(mkRow("T6", "in_progress", false))).toBe("claimed");
    expect(laneOf(mkRow("T7", "review", false))).toBe("verifying");
    expect(laneOf(mkRow("T8", "done", false))).toBe("sealed");

    const lanes = buildLanes([mkRow("T1", "blocked"), mkRow("T2", "backlog")]);
    expect(lanes.find((l) => l.id === "blocked")?.tasks.map((t) => t.code)).toEqual(["T1"]);
    expect(lanes.find((l) => l.id === "backlog")?.tasks.map((t) => t.code)).toEqual(["T2"]);
    expect(lanes.find((l) => l.id === "claimed")?.tasks).toEqual([]);
  });

  it("ri-writer preserves access_count, last_accessed_at, and sleep status='decayed' rows across reindex", async () => {
    const repoRoot = await makeTempDir("taskos-w1-reindex-ep-");
    const dbDir = await makeTempDir("taskos-w1-reindex-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    const ep = await recordEpisode(store, repoRoot, {
      summary: "Keep my recall stats across reindex",
      kind: "pitfall",
      failure_pattern: "verify_failed",
      owner_files: ["src/brain/ri-writer.ts"],
      importance_bps: 7000,
    });

    // Bump access_count and last_accessed_at via recall
    const recalled = recallPitfallsForPaths(store, ["src/brain/ri-writer.ts"], 3);
    expect(recalled).toHaveLength(1);

    // Also insert a stale low-salience episode and decay it via Non-REM sleep
    const oldDate = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString();
    store.exec(
      `INSERT INTO episodic_memory
       (episode_id, kind, summary_redacted, failure_pattern, owner_files,
        task_urn, plan_id, importance_bps, access_count, status, reversible,
        provenance_sha256, recorded_at)
       VALUES ('ep:decayed:1', 'failure', 'stale low salience', 'old_pat',
        '["src/old.ts"]', 'urn:test', '', 100, 2, 'active', 1, 'hash1', '${oldDate}');`
    );
    const sleepRes = runNonRemSleepConsolidation(store, { decayOlderThanDays: 90, minSalienceBps: 1000 });
    expect(sleepRes.decayed.some((d) => d.episode_id === "ep:decayed:1")).toBe(true);

    const beforeActive = store.get<{ access_count: number; last_accessed_at: string | null }>(
      "SELECT access_count, last_accessed_at FROM episodic_memory WHERE episode_id = ?;",
      ep.episode_id
    );
    expect(beforeActive?.access_count).toBe(1);
    expect(beforeActive?.last_accessed_at).toBeTruthy();

    // Run reindexBrainFromRepo — must NOT wipe access_count, last_accessed_at, or decayed row
    await reindexBrainFromRepo(store, repoRoot);

    const afterActive = store.get<{ access_count: number; last_accessed_at: string | null; status: string }>(
      "SELECT access_count, last_accessed_at, status FROM episodic_memory WHERE episode_id = ?;",
      ep.episode_id
    );
    expect(afterActive?.access_count).toBe(1);
    expect(afterActive?.last_accessed_at).toBe(beforeActive?.last_accessed_at);
    expect(afterActive?.status).toBe("active");

    const afterDecayed = store.get<{ status: string; access_count: number }>(
      "SELECT status, access_count FROM episodic_memory WHERE episode_id = ?;",
      "ep:decayed:1"
    );
    expect(afterDecayed?.status).toBe("decayed");
    expect(afterDecayed?.access_count).toBe(2);
  });

  it("em-recall matches owner_globs patterns alongside exact owner_files", async () => {
    const repoRoot = await makeTempDir("taskos-w1-glob-recall-");
    const dbDir = await makeTempDir("taskos-w1-glob-recall-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    await recordEpisode(store, repoRoot, {
      summary: "Brain writer pitfall",
      kind: "pitfall",
      failure_pattern: "verify_failed",
      owner_files: ["src/brain/ri-writer.ts"],
      importance_bps: 7500,
    });
    await recordEpisode(store, repoRoot, {
      summary: "Unrelated UI pitfall",
      kind: "pitfall",
      failure_pattern: "verify_failed",
      owner_files: ["ui/src/App.tsx"],
      importance_bps: 9000,
    });

    // Query with owner_globs via 4th arg
    const byGlobArg = recallPitfallsForPaths(store, ["src/other.ts"], 3, ["src/brain/*.ts"]);
    expect(byGlobArg.map((m) => m.summary)).toEqual(["Brain writer pitfall"]);

    // Query with glob pattern directly in ownerFiles
    const byGlobInFiles = recallPitfallsForPaths(store, ["src/**/*.ts"], 3);
    expect(byGlobInFiles.map((m) => m.summary)).toEqual(["Brain writer pitfall"]);

    // Non-matching single-segment glob must not match nested file
    const noNestedMatch = recallPitfallsForPaths(store, [], 3, ["src/*.ts"]);
    expect(noNestedMatch).toEqual([]);
  });

  it("InMemoryBrainStore filters rows accurately using WHERE clauses and parameters", () => {
    const store = new InMemoryBrainStore();
    stores.push(store);
    initializeBrainSchema(store);

    store.run(
      `INSERT INTO nodes (urn, kind, code, title, plan_id, wave_id, status, delivery_stage, owner_files, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      "urn:mw:work:org/r:p1:W1/T01",
      "task",
      "T01",
      "Task One",
      "p1",
      "W1",
      "todo",
      "local",
      "[]",
      "{}"
    );
    store.run(
      `INSERT INTO nodes (urn, kind, code, title, plan_id, wave_id, status, delivery_stage, owner_files, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      "urn:mw:work:org/r:p1:W1/T02",
      "task",
      "T02",
      "Task Two",
      "p1",
      "W1",
      "blocked",
      "na",
      "[]",
      "{}"
    );
    store.run(
      `INSERT INTO nodes (urn, kind, code, title, plan_id, wave_id, status, delivery_stage, owner_files, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      "urn:mw:work:org/r:p2:W1/T03",
      "task",
      "T03",
      "Task Three",
      "p2",
      "W1",
      "done",
      "verified_dev",
      "[]",
      "{}"
    );

    const p1Blocked = store.all<{ code: string; status: string }>(
      "SELECT code, status FROM nodes WHERE plan_id = ? AND status = ?;",
      "p1",
      "blocked"
    );
    expect(p1Blocked).toEqual([{ code: "T02", status: "blocked" }]);

    const updated = store.run(
      "UPDATE nodes SET status = ?, attempts = attempts + 1 WHERE code = ? AND plan_id = ?;",
      "in_progress",
      "T01",
      "p1"
    );
    expect(updated.changes).toBe(1);

    const t01 = store.get<{ status: string; attempts: number }>(
      "SELECT status, attempts FROM nodes WHERE code = ? AND plan_id = ?;",
      "T01",
      "p1"
    );
    expect(t01).toEqual({ status: "in_progress", attempts: 1 });

    const deleted = store.run("DELETE FROM nodes WHERE plan_id = ?;", "p2");
    expect(deleted.changes).toBe(1);

    const remaining = store.all<{ code: string }>("SELECT code FROM nodes ORDER BY code ASC;");
    expect(remaining).toEqual([{ code: "T01" }, { code: "T02" }]);
  });
});
