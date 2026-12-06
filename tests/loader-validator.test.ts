import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { discoverPlans, loadPlanBundle } from "../src/core/loader.js";

const REPO_ROOT = join(__dirname, "..");
import { validatePlanBundle } from "../src/core/validator.js";

// Fixture dirs live in %TEMP% and used to leak one tree per test run, which
// fills the host temp volume over repeated suites. Track and remove them.
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function writeLegacyPlan(dir: string, planId: string, masterMarkdown: string): Promise<void> {
  await mkdir(join(dir, ".plan"), { recursive: true });
  await writeFile(join(dir, ".plan", `${planId}.md`), masterMarkdown, "utf8");
}

async function writeTempV2Bundle(
  dir: string,
  planId: string,
  manifest: unknown,
  waves?: Array<{ wave_id: string; title?: string; wave_file?: string; tasks: unknown[] }>
): Promise<void> {
  const planDir = join(dir, ".plan", planId);
  const wavesDir = join(planDir, "waves");
  // ensure .plan dir exists too
  await mkdir(join(dir, ".plan"), { recursive: true });
  await mkdir(planDir, { recursive: true });
  await mkdir(wavesDir, { recursive: true });
  await writeFile(join(planDir, "manifest.json"), JSON.stringify(manifest), "utf8");
  if (waves) {
    for (const wave of waves) {
      const waveObj = {
        schema_version: "1.0.0",
        plan_id: planId,
        wave_id: wave.wave_id,
        title: `Wave ${wave.wave_id}`,
        tasks: wave.tasks,
      };
      const waveFilePath = join(wavesDir, `wave-${wave.wave_id.toLowerCase()}.json`);
      await writeFile(waveFilePath, JSON.stringify(waveObj), "utf8");
    }
  }
}

describe("loader + validator (Wave 1)", () => {
  it("detects missing spec section via anchor (regression for specs/W0.md#T01)", async () => {
    const dir = await makeTempDir("plan-taskos-missing-spec-");
    const specDir = join(dir, "specs");
    await mkdir(specDir, { recursive: true });
    await writeFile(join(specDir, "W0.md"), `# Spec W0\n\n## T02\n\nOnly T02 exists.\n`, "utf8");
    await writeTempV2Bundle(dir, "missingspec", {
      schema_version: "1.0.0",
      plan_id: "missingspec",
      title: "Missing Spec Section Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          wave_file: ".plan/missingspec/wave-1.md",
          depends_on: [],
        },
      ],
      documents: [],
    }, [
      {
        wave_id: "W1",
        title: "Wave 1",
        wave_file: ".plan/missingspec/wave-1.md",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/missingspec:W1/T01",
            code: "T01",
            kind: "task",
            title: "missing spec section task",
            lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
            governance: { owner_files: ["packages/plan-taskos/src/core/urn.ts"] },
            knowledge: { spec_files: ["specs/W0.md#T01"] },
            graph: { depends_on: [] },
            verification: { commands: [{ cmd: "npm test" }], acceptance_criteria: ["c1"] },
            projections: {},
          },
        ],
      },
    ]);
    const bundle = await loadPlanBundle(dir, "missingspec");
    expect(bundle).not.toBeNull();
    const result = await validatePlanBundle(bundle!);
    expect(result.valid).toBe(false);
    const missingSpecErrors = result.errors.filter((e) => e.code === "MISSING_SPEC_SECTION");
    expect(missingSpecErrors.length).toBe(1);
    expect(missingSpecErrors[0].message).toContain("T01");
  });

  it("loads clean plan from workspace root .plan/ if present", async () => {
    const bundles = await discoverPlans(REPO_ROOT);
    if (bundles.length > 0) {
      expect(bundles.length).toBeGreaterThan(0);
      const plan = bundles[0];
      expect(plan.manifest.plan_id).toBeDefined();
      const taskCount = plan.waves.reduce((sum, w) => sum + w.tasks.length, 0);
      expect(taskCount).toBeGreaterThanOrEqual(0);
    }
  });

  it("discovers both v2 bundle and legacy plans in .plan/", async () => {
    const dir = await makeTempDir("plan-taskos-discover-");
    // Write a v2 bundle
    await writeTempV2Bundle(dir, "v2-plan", {
      schema_version: "1.0.0",
      plan_id: "v2-plan",
      title: "V2 Test Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [{ id: "W1", title: "Wave 1", wave_file: ".plan/v2-plan/waves/wave-w1.json", depends_on: [] }],
      documents: [],
    }, [
      {
        wave_id: "W1",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/v2-plan:W1/T01",
            code: "T01",
            kind: "task",
            title: "v2 task",
            lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: {},
            verification: { commands: [{ cmd: "echo ok" }], acceptance_criteria: ["ok"] },
            projections: {},
          },
        ],
      },
    ]);

    // Write a legacy plan
    await writeLegacyPlan(
      dir,
      "legacy-plan",
      `# Legacy Plan\n\n- **Plan ID:** \`legacy-plan\`\n\n` +
        `- [ ] **T01** — legacy task\n` +
        `**Owner File(s):** src/b.ts\n` +
        `**Depends On:** None\n\n` +
        `## Exact Spec\n\n` +
        `Legacy.\n\n` +
        `## Acceptance Criteria\n\n` +
        `- ok\n\n` +
        `## Verify\n\necho ok\n`
    );

    const bundles = await discoverPlans(dir);
    expect(bundles.length).toBe(2);

    const v2 = bundles.find((b) => b.manifest.plan_id === "v2-plan");
    expect(v2).toBeDefined();
    expect(v2?.format).toBe("plan-taskos/v1");
    expect(v2?.waves[0]?.tasks.length).toBe(1);

    const legacy = bundles.find((b) => b.manifest.plan_id === "legacy-plan");
    expect(legacy).toBeDefined();
    expect(legacy?.format).toBe("legacy-markdown");
    expect(legacy?.waves.some((w) => w.tasks.length > 0)).toBe(true);
  });

  it("loads v2 bundle with specs and documents from bundle directory", async () => {
    const dir = await makeTempDir("plan-taskos-docs-");
    const planDir = join(dir, ".plan", "doc-plan");
    const specsDir = join(planDir, "specs");
    await mkdir(specsDir, { recursive: true });
    await writeFile(join(specsDir, "W1.md"), "# W1 Spec\n\nSpec content\n", "utf8");

    await writeTempV2Bundle(dir, "doc-plan", {
      schema_version: "1.0.0",
      plan_id: "doc-plan",
      title: "Doc Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [],
      documents: [],
    });

    const bundle = await loadPlanBundle(dir, "doc-plan");
    expect(bundle).not.toBeNull();
    expect(bundle?.documents.length).toBe(1);
    expect(bundle?.documents[0]?.slug).toBe("W1");
    expect(bundle?.documents[0]?.layer).toBe("specs");
  });

  it("returns empty array when .plan/ does not exist", async () => {
    const dir = await makeTempDir("plan-taskos-empty-");
    const bundles = await discoverPlans(dir);
    expect(bundles).toEqual([]);
  });

  it("loadPlanBundle returns null for missing plan", async () => {
    const bundle = await loadPlanBundle(".", "does-not-exist-plan");
    expect(bundle).toBeNull();
  });

  it("rejects owner_file with .. traversal", async () => {
    const dir = await makeTempDir("plan-taskos-bad-path-");
    await mkdir(join(dir, ".plan"), { recursive: true });
    await writeLegacyPlan(
      dir,
      "badpath",
      `# Bad Path Plan\n\n- [ ] **T01** — bad path task\n` +
        `**Owner File(s):** ../etc/passwd\n` +
        `**Depends On:** None\n\n` +
        `## Exact Spec\n\n` +
        `Do nothing.\n\n` +
        `## Acceptance Criteria\n\n` +
        `None.\n\n` +
        `## Expected Output\n\n` +
        `OK\n\n` +
        `## Verify\n\necho ok\n\n` +
        `## Commit\n\ngit commit --only x -m "x"\n`
    );
    const bundle = await loadPlanBundle(dir, "badpath");
    expect(bundle).not.toBeNull();
    const result = await validatePlanBundle(bundle!);
    const pathErrors = result.errors.filter((e) => e.code === "INVALID_PATH");
    expect(pathErrors.length).toBeGreaterThan(0);
  });

  it("rejects done task without proof envelope (anti-fake-completion)", async () => {
    const dir = await makeTempDir("plan-taskos-fake-completion-");
    await writeTempV2Bundle(dir, "fakecomplete", {
      schema_version: "1.0.0",
      plan_id: "fakecomplete",
      title: "Fake Completion Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          wave_file: ".plan/fakecomplete/wave-1.md",
          depends_on: [],
        },
      ],
      documents: [],
    }, [
      {
        wave_id: "W1",
        title: "Wave 1",
        wave_file: ".plan/fakecomplete/wave-1.md",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/fakecomplete:W1/T01",
            code: "T01",
            kind: "task",
            title: "done-without-proof",
            lifecycle: { status: "done", delivery_stage: "local", attempts: 1 },
            governance: { owner_files: ["packages/plan-taskos/src/core/urn.ts"] },
            graph: { depends_on: [] },
            knowledge: {},
            verification: { commands: [{ cmd: "npm test" }], acceptance_criteria: ["c1"] },
            projections: {},
          },
        ],
      },
    ]);
    const bundle = await loadPlanBundle(dir, "fakecomplete");
    expect(bundle).not.toBeNull();
    const result = await validatePlanBundle(bundle!);
    // v2 format "done" without proof triggers warning
    const fakeCompletion = result.warnings.some((e) => e.code === "MISSING_PROOF_WARNING");
    expect(fakeCompletion).toBe(true);
  });

  it("validates a clean v2 bundle", async () => {
    const dir = await makeTempDir("plan-taskos-clean-");
    await writeTempV2Bundle(dir, "cleanplan", {
      schema_version: "1.0.0",
      plan_id: "cleanplan",
      title: "Clean Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          wave_file: ".plan/cleanplan/wave-1.md",
          depends_on: [],
        },
      ],
      documents: [],
    }, [
      {
        wave_id: "W1",
        title: "Wave 1",
        wave_file: ".plan/cleanplan/wave-1.md",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/cleanplan:W1/T01",
            code: "T01",
            kind: "task",
            title: "clean task",
            lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
            governance: { owner_files: ["packages/plan-taskos/src/core/urn.ts"] },
            graph: { depends_on: [] },
            knowledge: {},
            verification: { commands: [{ cmd: "npm test" }], acceptance_criteria: ["c1"] },
            projections: {},
          },
        ],
      },
    ]);
    const bundle = await loadPlanBundle(dir, "cleanplan");
    expect(bundle).not.toBeNull();
    const result = await validatePlanBundle(bundle!);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("detects duplicate codes across waves", async () => {
    const dir = await makeTempDir("plan-taskos-dup-");
    await writeTempV2Bundle(dir, "dupplan", {
      schema_version: "1.0.0",
      plan_id: "dupplan",
      title: "Dup Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          wave_file: ".plan/dupplan/wave-1.md",
          depends_on: [],
        },
        {
          id: "W2",
          title: "Wave 2",
          wave_file: ".plan/dupplan/wave-2.md",
          depends_on: [],
        },
      ],
      documents: [],
    }, [
      {
        wave_id: "W1",
        title: "Wave 1",
        wave_file: ".plan/dupplan/wave-1.md",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/dupplan:W1/T01",
            code: "T01",
            kind: "task",
            title: "task one",
            lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
            governance: { owner_files: ["a.ts"] },
            graph: { depends_on: [] },
            knowledge: {},
            verification: { commands: [{ cmd: "echo" }], acceptance_criteria: ["c1"] },
            projections: {},
          },
        ],
      },
      {
        wave_id: "W2",
        title: "Wave 2",
        wave_file: ".plan/dupplan/wave-2.md",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/test/dupplan:W2/T01",
            code: "T01",
            kind: "task",
            title: "task one duplicate",
            lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
            governance: { owner_files: ["b.ts"] },
            graph: { depends_on: [] },
            knowledge: {},
            verification: { commands: [{ cmd: "echo" }], acceptance_criteria: ["c1"] },
            projections: {},
          },
        ],
      },
    ]);
    const bundle = await loadPlanBundle(dir, "dupplan");
    expect(bundle).not.toBeNull();
    const result = await validatePlanBundle(bundle!);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "DUPLICATE_CODE")).toBe(true);
  });
});
