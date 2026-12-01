import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { queryTwoHopContext, queryBlastRadiusImpact, exportSubgraph } from "../src/brain/knowledge-graph.js";
import { recordEpisode } from "../src/brain/episodic-memory.js";

async function seedKgFixture(repoRoot: string): Promise<void> {
  const planDir = join(repoRoot, ".plan", "kg-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await writeFile(join(planDir, "ADR-001-kg.md"), "# ADR-001 KG\n", "utf8");
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "kg-plan",
      title: "KG Fixture",
      repo: { org: "moonwitness", name: "kg", target_branch: "main" },
      adr_file: ".plan/kg-plan/ADR-001-kg.md",
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: "kg-plan", orm_project_code: "KG" },
      waves: [{ id: "W1", title: "Wave 1", wave_file: ".plan/kg-plan/waves/W1.json", depends_on: [] }],
      documents: [],
    }),
    "utf8"
  );
  await writeFile(
    join(planDir, "waves", "W1.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "kg-plan",
      wave_id: "W1",
      title: "Wave 1",
      tasks: [
        {
          urn: "urn:mw:work:moonwitness/kg:kg-plan:W1/T01",
          code: "T01",
          kind: "task",
          title: "Core Brain",
          lifecycle: { status: "done", delivery_stage: "verified_dev", model_tier: "fast", attempts: 1 },
          governance: { owner_files: ["src/brain/storage.ts"] },
          graph: { depends_on: [] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: { taskos_code: "T01" },
        },
        {
          urn: "urn:mw:work:moonwitness/kg:kg-plan:W1/T02",
          code: "T02",
          kind: "task",
          title: "Downstream Consumer",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "standard", attempts: 0 },
          governance: { owner_files: ["src/brain/storage.ts", "src/consumer.ts"] },
          graph: { depends_on: ["T01"] },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: { taskos_code: "T02" },
        },
      ],
    }),
    "utf8"
  );
}

describe("knowledge-graph: 2-hop context, blast radius, export subgraph", () => {
  let store: BrainStorageDriver;
  let repoRoot: string;
  let dbDir: string;

  beforeEach(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), "plan-taskos-kg-repo-"));
    dbDir = await mkdtemp(join(tmpdir(), "plan-taskos-kg-db-"));
    store = await openBrainStore({ dbPath: join(dbDir, "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
    await seedKgFixture(repoRoot);
    await recordEpisode(store, repoRoot, {
      summary: "Storage timeout on lock",
      kind: "failure",
      failure_pattern: "verify_failed",
      owner_files: ["src/brain/storage.ts"],
      task_urn: "urn:mw:work:moonwitness/kg:kg-plan:W1/T01",
      plan_id: "kg-plan",
    });
    await reindexBrainFromRepo(store, repoRoot);
  });

  afterEach(async () => {
    store.close();
    await rm(repoRoot, { recursive: true, force: true }).catch(() => {});
    await rm(dbDir, { recursive: true, force: true }).catch(() => {});
  });

  it("queryTwoHopContext returns real sibling tasks, ADRs, and prior failures", () => {
    const result = queryTwoHopContext(store, "urn:mw:work:moonwitness/kg:kg-plan:W1/T01");
    expect(result.siblingTasksOnSameFiles.length).toBeGreaterThan(0);
    expect(Array.isArray(result.linkedAdrs)).toBe(true);
    expect(result.priorFailuresOnSameFiles.length).toBeGreaterThan(0);
  });

  it("queryBlastRadiusImpact on a file path finds both direct and downstream dependent tasks", () => {
    const result = queryBlastRadiusImpact(store, "src/brain/storage.ts", 4);
    const urns = result.impactedTasks.map((t) => t.urn);
    expect(urns).toContain("urn:mw:work:moonwitness/kg:kg-plan:W1/T01");
    expect(urns).toContain("urn:mw:work:moonwitness/kg:kg-plan:W1/T02");
    expect(result.failureEpisodes.length).toBeGreaterThan(0);
  });

  it("queryBlastRadiusImpact on a task URN traverses canonical depends_on edges", () => {
    const result = queryBlastRadiusImpact(store, "urn:mw:work:moonwitness/kg:kg-plan:W1/T01", 4);
    const urns = result.impactedTasks.map((t) => t.urn);
    expect(urns).toContain("urn:mw:work:moonwitness/kg:kg-plan:W1/T02");
  });

  it("exportSubgraph returns compact nodes and edges around centerUrn", () => {
    const center = "urn:mw:work:moonwitness/kg:kg-plan:W1/T01";
    const subgraph = exportSubgraph(store, { planId: "kg-plan", centerUrn: center, maxHops: 2 });
    expect(subgraph.nodes.some((n) => n.urn === center)).toBe(true);
    expect(subgraph.edges.length).toBeGreaterThan(0);
  });

  it("exportSubgraph with planId only exports full plan subgraph", () => {
    const subgraph = exportSubgraph(store, { planId: "kg-plan" });
    expect(subgraph.nodes.length).toBeGreaterThan(0);
    expect(subgraph.edges.length).toBeGreaterThan(0);
  });
});
