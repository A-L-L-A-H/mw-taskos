import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverPlans, loadPlanBundle } from "../src/core/loader.js";
import { validatePlanBundle } from "../src/core/validator.js";
import { matchesTaskIdentifier } from "../src/core/urn.js";
import { validateTaskQuality } from "../src/core/task-quality.js";
import { buildPlanSyncPayload, fetchOrmPlanSyncSnapshot } from "../src/adapters/orm-http.adapter.js";
import { cmdLint } from "../src/cli-commands-exec.js";
import type { PlanTaskIR } from "../src/core/types.js";

describe("Unified WorkGraph v2 (roadmap + v2-loader + quality + orm-http)", () => {
  it("discovers docs/roadmap/tasks.json v2, resolves ROADMAP.md checkboxes, and matches dotted IDs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-roadmap-v2-"));
    try {
      await mkdir(join(dir, "docs", "roadmap", "milestones"), { recursive: true });
      await writeFile(
        join(dir, "ROADMAP.md"),
        ["- [x] M0.01 Baseline inventory", "- [ ] M0.02 Next step"].join("\n"),
        "utf8"
      );
      await writeFile(
        join(dir, "docs", "roadmap", "milestones", "M0.json"),
        JSON.stringify({
          milestone: "M0",
          tasks: [
            {
              id: "M0.01",
              title: "Baseline inventory",
              milestone: "M0",
              dependsOn: [],
              output: "docs/engineering/inventory.md",
              detailFile: "docs/roadmap/00-baseline.md",
              priority: "p0",
            },
            {
              id: "M0.02",
              title: "Next step",
              milestone: "M0",
              dependsOn: ["M0.01"],
              output: "docs/engineering/next.md",
              detailFile: "docs/roadmap/00-baseline.md",
              status: "todo",
              priority: "p1",
            },
          ],
        }),
        "utf8"
      );
      await writeFile(
        join(dir, "docs", "roadmap", "tasks.json"),
        JSON.stringify({
          schemaVersion: 2,
          schema_version: "2.0.0",
          plan_id: "roadmap",
          title: "Roadmap",
          repo: { org: "moonwitness", name: "mw-moonwitness", target_branch: "dev" },
          milestones: [
            {
              id: "M0",
              title: "M0 Baseline",
              file: "docs/roadmap/milestones/M0.json",
              spec_file: "docs/roadmap/00-baseline.md",
              depends_on: [],
            },
          ],
        }),
        "utf8"
      );

      const plans = await discoverPlans(dir);
      expect(plans.length).toBe(1);
      const roadmap = await loadPlanBundle(dir, "roadmap");
      expect(roadmap).not.toBeNull();
      expect(roadmap!.format).toBe("roadmap/v2");
      expect(roadmap!.waves.length).toBe(1);

      const [t1, t2] = roadmap!.waves[0]!.tasks;
      expect(t1!.lifecycle.status).toBe("done");
      expect(t1!.code).toBe("M0_01");
      expect(t1!.display_code).toBe("M0.01");
      expect(t2!.lifecycle.status).toBe("todo");
      expect(t2!.graph.depends_on).toEqual(["M0_01"]);

      expect(matchesTaskIdentifier(t1!, "M0.01")).toBe(true);
      expect(matchesTaskIdentifier(t1!, "M0_01")).toBe(true);
      expect(matchesTaskIdentifier(t1!, t1!.urn)).toBe(true);

      const validation = await validatePlanBundle(roadmap!, { repoRoot: dir });
      expect(validation.valid).toBe(true);

      const payload = buildPlanSyncPayload(roadmap!);
      expect(payload.schema_version).toBe("2.0.0");
      expect(payload.project.source_kind).toBe("roadmap");
      expect(payload.tasks[0]!.display_code).toBe("M0.01");
      expect(payload.tasks[0]!.work_status).toBe("done");
      expect(payload.tasks[1]!.depends_on).toEqual(["roadmap.M0_01"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("loads external json wave_file paths and hydrates compact task defaults in v2-loader", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-ext-wave-"));
    try {
      await mkdir(join(dir, ".plan", "ext", "specs"), { recursive: true });
      await mkdir(join(dir, "custom-waves"), { recursive: true });
      await writeFile(join(dir, ".plan", "ext", "specs", "W0.md"), "# W0\n\n## T01\n", "utf8");
      await writeFile(
        join(dir, ".plan", "ext", "manifest.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          plan_id: "ext",
          title: "External Wave",
          repo: { org: "local", name: "repo", target_branch: "dev" },
          adr_file: ".plan/ext/ADR-001-ext.md",
          execution_policy: {
            max_attempts_per_task: 2,
            default_model_tier: "fast",
            escalation_chain: ["fast", "standard"],
            require_clean_scope: true,
            auto_commit: false,
          },
          projections: { github_fold_mode: "wave", taskos_project: "ext", orm_project_code: "ext" },
          waves: [{ id: "W0", title: "Wave 0", wave_file: "custom-waves/W0.json", depends_on: [] }],
          documents: [],
        }),
        "utf8"
      );
      await writeFile(
        join(dir, "custom-waves", "W0.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          plan_id: "ext",
          wave_id: "W0",
          title: "Wave 0",
          tasks: [
            {
              code: "T01",
              title: "Compact task",
              governance: { owner_files: ["src/a.ts"] },
              verification: { commands: [{ cmd: "bun test" }], acceptance_criteria: ["a.test.ts exits 0"] },
            },
          ],
        }),
        "utf8"
      );

      const loaded = await loadPlanBundle(dir, "ext");
      expect(loaded).not.toBeNull();
      expect(loaded!.waves.length).toBe(1);
      const t01 = loaded!.waves[0]!.tasks[0]!;
      expect(t01.urn).toBe("urn:mw:work:local/repo:ext:W0/T01");
      expect(t01.lifecycle.delivery_stage).toBe("local");
      expect(t01.projections.taskos_code).toBe("T01");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("checks non-binary acceptance words on word boundaries only", () => {
    const baseTask = (ac: string): PlanTaskIR =>
      ({
        urn: "urn:mw:work:local/repo:p:W0/T01",
        code: "T01",
        kind: "task",
        title: "Validate inventory parser",
        lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
        governance: { owner_files: ["src/a.ts"] },
        graph: { depends_on: [] },
        knowledge: {},
        verification: { commands: [{ cmd: "bun test" }], acceptance_criteria: [ac] },
        projections: {},
      }) as PlanTaskIR;

    expect(validateTaskQuality(baseTask("Handles goods catalog endpoint with HTTP 200"), "W0")).toEqual([]);
    expect(validateTaskQuality(baseTask("Handles good results"), "W0").length).toBe(1);
  });

  it("repairs overflowing owner_files and missing spec headings with lint --fix", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-lint-fix-"));
    try {
      await mkdir(join(dir, ".plan", "fixme", "waves"), { recursive: true });
      await mkdir(join(dir, ".plan", "fixme", "specs"), { recursive: true });
      await writeFile(join(dir, ".plan", "fixme", "specs", "W0.md"), "# W0\n", "utf8");
      await writeFile(
        join(dir, ".plan", "fixme", "manifest.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          plan_id: "fixme",
          title: "Fixable Plan",
          repo: { org: "local", name: "repo", target_branch: "dev" },
          adr_file: ".plan/fixme/ADR-001.md",
          execution_policy: {
            max_attempts_per_task: 2,
            default_model_tier: "fast",
            escalation_chain: ["fast", "standard"],
            require_clean_scope: true,
            auto_commit: false,
          },
          projections: { github_fold_mode: "wave", taskos_project: "fixme", orm_project_code: "fixme" },
          waves: [
            {
              id: "W0",
              title: "Wave 0",
              wave_file: ".plan/fixme/waves/W0.json",
              spec_file: ".plan/fixme/specs/W0.md",
              depends_on: [],
            },
          ],
          documents: [],
        }),
        "utf8"
      );
      await writeFile(
        join(dir, ".plan", "fixme", "waves", "W0.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          plan_id: "fixme",
          wave_id: "W0",
          title: "Wave 0",
          tasks: [
            {
              urn: "urn:mw:work:local/repo:fixme:W0/T01",
              code: "T01",
              kind: "task",
              title: "Overflowing files",
              lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
              governance: { owner_files: ["a.ts", "b.ts", "c.ts", "d.ts"] },
              graph: { depends_on: [] },
              knowledge: { spec_files: [".plan/fixme/specs/W0.md#T01"] },
              verification: { commands: [{ cmd: "bun test" }], acceptance_criteria: ["exits 0"] },
              projections: {},
            },
          ],
        }),
        "utf8"
      );

      await cmdLint(dir, { command: "lint", positional: ["fixme"], flags: { fix: true } }, true);
      const fixedWave = JSON.parse(await readFile(join(dir, ".plan", "fixme", "waves", "W0.json"), "utf8"));
      expect(fixedWave.tasks[0].governance.owner_files).toEqual(["a.ts", "b.ts", "c.ts"]);
      expect(fixedWave.tasks[0].governance.owner_globs).toEqual(["d.ts"]);
      const specAfter = await readFile(join(dir, ".plan", "fixme", "specs", "W0.md"), "utf8");
      expect(specAfter).toContain("## T01 - Overflowing files");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("fetchOrmPlanSyncSnapshot handles 404 and 200 responses cleanly", async () => {
    const missing = await fetchOrmPlanSyncSnapshot("roadmap", {
      baseUrl: "http://127.0.0.1:9999/api",
      fetchFn: (async () => new Response("", { status: 404 })) as typeof fetch,
    });
    expect(missing).toBeNull();

    const found = await fetchOrmPlanSyncSnapshot("roadmap", {
      baseUrl: "http://127.0.0.1:9999/api",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ project: { code: "roadmap", name: "Roadmap", external_ref: "urn:mw:work:x" }, milestones: [], tasks: [] }),
          { status: 200 }
        )) as typeof fetch,
    });
    expect(found?.project.code).toBe("roadmap");
  });
});
