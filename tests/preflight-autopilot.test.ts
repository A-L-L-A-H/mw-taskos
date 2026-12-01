import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { recordEpisode } from "../src/brain/episodic-memory.js";
import { runPreflightCheck } from "../src/cli-preflight.js";
import { runAutopilotCycle } from "../src/runner/autopilot.js";
import { createObservatoryEventBus } from "../src/server/observatory-events.js";

async function seedAutopilotFixture(repoRoot: string): Promise<void> {
  const planDir = join(repoRoot, ".plan", "auto-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await writeFile(join(planDir, "ADR-001-auto.md"), "# ADR-001 Auto\n", "utf8");
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "auto-plan",
      title: "Autopilot Plan",
      repo: { org: "moonwitness", name: "auto", target_branch: "main" },
      adr_file: ".plan/auto-plan/ADR-001-auto.md",
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: "auto-plan", orm_project_code: "AUTO" },
      waves: [{ id: "W1", title: "Wave 1", wave_file: ".plan/auto-plan/waves/W1.json", depends_on: [] }],
      documents: [],
    }),
    "utf8",
  );
  await writeFile(
    join(planDir, "waves", "W1.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "auto-plan",
      wave_id: "W1",
      title: "Wave 1",
      tasks: [
        {
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
          code: "T01",
          kind: "task",
          title: "Primary Module A",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
          governance: { owner_files: ["src/a.ts"] },
          graph: { depends_on: [] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: { taskos_code: "T01" },
        },
        {
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T02",
          code: "T02",
          kind: "task",
          title: "Overlapping Module A",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
          governance: { owner_files: ["src/a.ts"] },
          graph: { depends_on: [] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: {},
        },
        {
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T03",
          code: "T03",
          kind: "task",
          title: "Disjoint Module B",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
          governance: { owner_files: ["src/b.ts"] },
          graph: { depends_on: [] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: {},
        },
        {
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T04",
          code: "T04",
          kind: "task",
          title: "Downstream Dependent",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "standard", attempts: 0 },
          governance: { owner_files: ["src/c.ts"] },
          graph: { depends_on: ["T01"] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: {},
        },
      ],
    }),
    "utf8",
  );
}

describe("preflight, autopilot, and observatory event bus", () => {
  let root = "";
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-auto-"));
    await seedAutopilotFixture(root);
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite") });
    initializeBrainSchema(store);
    await reindexBrainFromRepo(store, root);
    await recordEpisode(store, root, {
      kind: "pitfall",
      summary: "Avoid unclosed SQLite handle in src/a.ts",
      failure_pattern: "resource_leak",
      owner_files: ["src/a.ts"],
      task_urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
      plan_id: "auto-plan",
      importance_bps: 8500,
    });
  });

  afterEach(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });

  it("reports impacted tasks & recalled pitfalls and blocks in --strict mode", () => {
    const nonStrict = runPreflightCheck(store, root, { files: ["src/a.ts"], strict: false });
    expect(nonStrict.ok).toBe(true);
    expect(nonStrict.changedFiles).toEqual(["src/a.ts"]);
    expect(nonStrict.impactedTasks.map((t) => t.code)).toContain("T01");
    expect(nonStrict.impactedTasks.map((t) => t.code)).toContain("T04");
    expect(nonStrict.pitfalls.length).toBeGreaterThanOrEqual(1);
    expect(nonStrict.pitfalls[0]?.summary).toContain("Avoid unclosed SQLite handle");

    const strict = runPreflightCheck(store, root, { files: ["src/a.ts"], strict: true });
    expect(strict.ok).toBe(false);
    expect(strict.warnings.length).toBeGreaterThanOrEqual(1);
  });

  it("selects pairwise-disjoint ready frontier in dry-run autopilot without mutating swarm", async () => {
    const res = await runAutopilotCycle(store, root, {
      planId: "auto-plan",
      maxParallel: 4,
      dryRun: true,
    });
    expect(res.dryRun).toBe(true);
    expect(res.planId).toBe("auto-plan");
    expect(res.frontierCount).toBe(2);
    expect(res.dispatched.map((d) => d.taskCode)).toEqual(["T01", "T03"]);
    expect(res.dispatched.every((d) => d.spawned === false)).toBe(true);

    const members = store.all("SELECT * FROM swarm_members;");
    expect(members.length).toBe(0);
  });

  it("debounces rapid observatory event emissions and closes cleanly", async () => {
    const fired: string[] = [];
    const bus = createObservatoryEventBus(root, (ev) => fired.push(ev), 40);
    bus.emit("plan:changed");
    bus.emit("lease:changed");
    bus.emit("swarm:changed");
    await new Promise((r) => setTimeout(r, 90));
    bus.close();
    expect(fired.length).toBe(1);
    expect(fired[0]).toBe("swarm:changed");
  });
});
