import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { compileCognitiveMicroBrief } from "../src/runner/brief-compiler.js";
import { discoverPlans } from "../src/core/loader.js";
import { recordEpisode } from "../src/brain/episodic-memory.js";

async function seedFixtureRepo(repoRoot: string): Promise<void> {
  const planDir = join(repoRoot, ".plan", "fixture-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await mkdir(join(repoRoot, ".agents", "rules"), { recursive: true });

  await writeFile(
    join(planDir, "ADR-001-fixture.md"),
    "# ADR-001 Fixture\n\nKeep modules deterministic.\n",
    "utf8"
  );
  await writeFile(
    join(repoRoot, ".agents", "rules", "learned-invariants.md"),
    "# Learned Invariants\n\n### INV-001\n**Pattern:** src/**\nKeep exports pure.\n",
    "utf8"
  );
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "fixture-plan",
      title: "Fixture Plan",
      repo: { org: "moonwitness", name: "fixture", target_branch: "main" },
      adr_file: ".plan/fixture-plan/ADR-001-fixture.md",
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: "fixture-plan", orm_project_code: "FIX" },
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
    }),
    "utf8"
  );
  await writeFile(
    join(planDir, "specs", "W1.md"),
    [
      "# Wave 1 Spec",
      "",
      "## T01 — Seed Engine",
      "Build the core seed engine cleanly.",
      "DO NOT bypass validation.",
      "",
      "## T02 — Consumer Layer",
      "Connect consumer to seed engine.",
      "",
    ].join("\n"),
    "utf8"
  );
  await writeFile(
    join(planDir, "waves", "W1.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "fixture-plan",
      wave_id: "W1",
      title: "Wave 1",
      tasks: [
        {
          urn: "urn:mw:work:moonwitness/fixture:fixture-plan:W1/T01",
          code: "T01",
          kind: "task",
          title: "Seed Engine",
          lifecycle: { status: "done", delivery_stage: "verified_dev", model_tier: "fast", attempts: 1 },
          governance: {
            owner_files: ["src/seed.ts"],
            invariants: [{ id: "INV-001", rule: "Keep exports pure." }],
            do_not: ["Do not mutate globals"],
          },
          graph: { depends_on: [] },
          knowledge: { spec_files: ["specs/W1.md#T01"], adr_files: [".plan/fixture-plan/ADR-001-fixture.md"] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["seed passes"] },
          projections: { taskos_code: "T01" },
        },
        {
          urn: "urn:mw:work:moonwitness/fixture:fixture-plan:W1/T02",
          code: "T02",
          kind: "task",
          title: "Consumer Layer",
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "standard", attempts: 0 },
          governance: { owner_files: ["src/seed.ts", "src/consumer.ts"] },
          graph: { depends_on: ["T01"] },
          knowledge: { spec_files: ["specs/W1.md#T02"] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["consumer passes"] },
          projections: { taskos_code: "T02" },
        },
      ],
    }),
    "utf8"
  );
}

describe(
  "brief-compiler: O(1) bounded char budget, spec slicing, 2-hop context, INV-* injection, top-3 pitfalls",
  () => {
    let store: BrainStorageDriver;
    let repoRoot: string;
    let dbDir: string;

    beforeEach(async () => {
      repoRoot = await mkdtemp(join(tmpdir(), "plan-taskos-brief-repo-"));
      dbDir = await mkdtemp(join(tmpdir(), "plan-taskos-brief-db-"));
      const dbPath = join(dbDir, "taskos.sqlite");
      store = await openBrainStore({ dbPath, mode: "sqlite" });
      initializeBrainSchema(store);
      await seedFixtureRepo(repoRoot);
      await recordEpisode(store, repoRoot, {
        summary: "Watch out for unvalidated input in src/seed.ts",
        kind: "failure",
        failure_pattern: "verify_failed",
        owner_files: ["src/seed.ts"],
        task_urn: "urn:mw:work:moonwitness/fixture:fixture-plan:W1/T01",
        plan_id: "fixture-plan",
      });
      await reindexBrainFromRepo(store, repoRoot);
    });

    afterEach(async () => {
      store.close();
      await rm(repoRoot, { recursive: true, force: true }).catch(() => {});
      await rm(dbDir, { recursive: true, force: true }).catch(() => {});
    });

    it("compileCognitiveMicroBrief returns structured brief with all 6 planes", async () => {
      const bundles = await discoverPlans(repoRoot);
      expect(bundles).toHaveLength(1);
      const bundle = bundles[0]!;

      const brief = await compileCognitiveMicroBrief(store, bundle, "T02", { maxChars: 3200, repoRoot });

      expect(brief.identity.code).toBe("T02");
      expect(brief.identity.wave).toBe("W1");
      expect(brief.scope.ownerFiles).toContain("src/seed.ts");
      expect(brief.spec.exactSpecExcerpt).toContain("Connect consumer to seed engine.");
      expect(brief.spec.acceptanceCriteria).toEqual(["consumer passes"]);
      expect(brief.spec.verifyCommands.length).toBeGreaterThan(0);
      expect(brief.cognitiveContext.siblingProofs.length).toBeLessThanOrEqual(2);
      expect(brief.cognitiveContext.pitfalls.length).toBeLessThanOrEqual(3);
    });

    it("output stays O(1) bounded by maxChars regardless of plan size", async () => {
      const [bundle] = await discoverPlans(repoRoot);
      expect(bundle).toBeDefined();

      for (const code of ["T01", "T02"]) {
        const brief = await compileCognitiveMicroBrief(store, bundle!, code, { maxChars: 3200 });
        expect(brief.renderedMarkdown.length).toBeLessThanOrEqual(3200);
      }
    });

    it("exact spec slicing loads only the target task section", async () => {
      const [bundle] = await discoverPlans(repoRoot);
      const brief = await compileCognitiveMicroBrief(store, bundle!, "T02", { repoRoot });
      expect(brief.spec.exactSpecExcerpt).toContain("Connect consumer to seed engine.");
      expect(brief.spec.exactSpecExcerpt).not.toContain("Build the core seed engine");
    });

    it("includes top-3 redacted episodic pitfalls for shared owner files", async () => {
      const [bundle] = await discoverPlans(repoRoot);
      const brief = await compileCognitiveMicroBrief(store, bundle!, "T02", { repoRoot });
      expect(brief.cognitiveContext.pitfalls.length).toBeGreaterThan(0);
      expect(brief.cognitiveContext.pitfalls.length).toBeLessThanOrEqual(3);
      expect(brief.cognitiveContext.pitfalls[0]?.summary).toContain("src/seed.ts");
    });
  }
);
