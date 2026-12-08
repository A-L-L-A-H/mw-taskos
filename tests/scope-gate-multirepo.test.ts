import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import {
  captureBaselineDirtyFiles,
  checkOwnerFileScope,
  inspectChangedFiles,
  parseGitStatusZ,
} from "../src/runner/scope-gate.js";
import { claimTaskLease, getActiveLease, releaseTaskLease } from "../src/runner/lease-manager.js";
import { handleLeaseClaim } from "../src/runner/proof-runner/state.js";
import { exportSwarmWaveManifest, MODEL_TIER_ROUTING } from "../src/adapters/swarm.adapter.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../src/core/types.js";

function initGitRepo(dir: string): void {
  execSync("git init --initial-branch=main", { cwd: dir, stdio: "ignore" });
  execSync("git config user.name 'Test User'", { cwd: dir, stdio: "ignore" });
  execSync("git config user.email 'test@example.com'", { cwd: dir, stdio: "ignore" });
}

describe("multi-repo scope-gate, lease baseline, vendor-agnostic routing & authoring CLI", () => {
  let root: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-multirepo-"));
    const dbPath = join(root, ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rm(root, { recursive: true, force: true });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  });

  it("ignores dirty sibling repos when inspecting scoped multi-repo targets", async () => {
    const targetRepo = join(root, "mw-alpha");
    const siblingRepo = join(root, "mw-beta");
    await mkdir(join(targetRepo, "src"), { recursive: true });
    await mkdir(join(siblingRepo, "src"), { recursive: true });
    initGitRepo(targetRepo);
    initGitRepo(siblingRepo);
    await writeFile(join(targetRepo, "src", "owned.ts"), "export const a = 1;\n", "utf8");
    await writeFile(join(siblingRepo, "src", "dirty.ts"), "export const b = 2;\n", "utf8");

    const scoped = await inspectChangedFiles(root, { targetPaths: ["mw-alpha/src/owned.ts"] });
    expect(scoped.all).toEqual(["mw-alpha/src/owned.ts"]);

    const check = checkOwnerFileScope(scoped.all, ["mw-alpha/src/owned.ts"], [], []);
    expect(check.ok).toBe(true);
    expect(check.outOfScopeFiles).toEqual([]);
  });

  it("supports globMatchesPath on owner_globs and parses NUL-delimited renames & spaces", () => {
    const sample =
      " M src/with spaces.ts\0R  src/new name.ts\0src/old name.ts\0?? src/nested/file.ts\0";
    const parsed = parseGitStatusZ(sample);
    expect(parsed.staged).toEqual(["src/new name.ts"]);
    expect(parsed.unstaged).toEqual(["src/with spaces.ts"]);
    expect(parsed.untracked).toEqual(["src/nested/file.ts"]);
    expect(parsed.all).toEqual(["src/new name.ts", "src/with spaces.ts", "src/nested/file.ts"]);

    const check = checkOwnerFileScope(
      ["mw-dock/apps/api/src/a.ts", "mw-dock/apps/api/tests/a.test.ts", "mw-xv/other.ts"],
      ["mw-dock/apps/api/src/**"],
      ["mw-dock/apps/api/tests/**"],
      ["mw-xv/other.ts"]
    );
    expect(check.ok).toBe(true);
    expect(check.ownedChanged).toEqual(["mw-dock/apps/api/src/a.ts", "mw-dock/apps/api/tests/a.test.ts"]);
  });

  it("persists claim-time baselineDirtyFiles in SQLite leases table", async () => {
    const targetRepo = join(root, "mw-alpha");
    await mkdir(join(targetRepo, "src"), { recursive: true });
    initGitRepo(targetRepo);
    await writeFile(join(targetRepo, "src", "preexisting.ts"), "export const pre = 1;\n", "utf8");

    const baseline = await captureBaselineDirtyFiles(root, { targetPaths: ["mw-alpha/src/owned.ts"] });
    const urn = "urn:mw:work:org/repo:demo:W0/T01";
    const claim = await claimTaskLease(store, {
      taskUrn: urn,
      agentRuntime: "universal-agent",
      sessionId: "sess-1",
      modelTier: "fast",
      repoRoot: root,
      baselineDirtyFiles: baseline,
    });
    expect(claim.ok).toBe(true);
    const active = getActiveLease(store, urn, "sess-1");
    expect(JSON.parse(active?.baseline_dirty_json ?? "[]")).toEqual(["mw-alpha/src/preexisting.ts"]);
  });

  it("maps vendor-agnostic capability tiers & resolves legacy aliases through model_routing", () => {
    expect(MODEL_TIER_ROUTING.fast).toBe("tier:fast");
    expect(MODEL_TIER_ROUTING.standard).toBe("tier:standard");
    expect(MODEL_TIER_ROUTING.deep).toBe("tier:deep");

    const task: PlanTaskIR = {
      urn: "urn:mw:work:org/repo:demo:W0/T01",
      code: "T01",
      kind: "task",
      title: "Route task cleanly",
      lifecycle: { status: "todo", delivery_stage: "local", model_tier: "flash", attempts: 0 },
      governance: { owner_files: ["src/a.ts"] },
      graph: { depends_on: [] },
      knowledge: { spec_files: [] },
      verification: {
        commands: [{ cmd: "node -e \"process.exit(0)\"" }],
        acceptance_criteria: ["module exports handler"],
      },
      projections: {},
    };
    const bundle: LoadedPlanBundle = {
      format: "plan-taskos/v1",
      manifest: {
        schema_version: "1.0.0",
        plan_id: "demo",
        title: "Demo",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/demo/ADR-001-demo.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
          model_routing: { fast: "ollama/qwen2.5-coder:14b" },
        },
        projections: { github_fold_mode: "wave", taskos_project: "demo", orm_project_code: "demo" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/demo/waves/W0.json", depends_on: [] }],
        documents: [],
      },
      waves: [{ schema_version: "1.0.0", plan_id: "demo", wave_id: "W0", title: "Wave 0", tasks: [task] }],
      documents: [],
      source_path: ".plan/demo",
    };
    const swarm = exportSwarmWaveManifest(store, bundle, { waveId: "W0" });
    expect(swarm.workers[0]?.routedModel).toBe("ollama/qwen2.5-coder:14b");
  });

  it("authors, validates, and reports status via compile-spec, wave add, task add & status", async () => {
    initGitRepo(root);
    const bpPath = join(root, "blueprint.json");
    await writeFile(
      bpPath,
      JSON.stringify({
        plan_id: "native-plan",
        title: "Native Authoring Test",
        default_model_tier: "fast",
        waves: [
          {
            id: "W0",
            title: "Wave Zero",
            tasks: [
              {
                code: "T01",
                title: "Add module one",
                owner_files: ["src/one.ts"],
                verify: ["node -e \"process.exit(0)\""],
                acceptance_criteria: ["one.ts exists"],
              },
            ],
          },
        ],
      }),
      "utf8"
    );

    const cliPath = join(__dirname, "..", "dist", "cli.js");
    const run = (args: string[]) =>
      spawnSync(
        process.execPath,
        [cliPath, ...args, "--repo", root, "--json"],
        { encoding: "utf8", windowsHide: true }
      );

    const compiled = run(["compile-spec", "--from", "blueprint.json"]);
    expect(compiled.status).toBe(0);
    const addWaveArgs = ["wave", "add", "native-plan", "--id", "W1", "--title", "Wave One", "--depends-on", "W0"];
    expect(run(addWaveArgs).status).toBe(0);
    const addTaskArgs = [
      "task",
      "add",
      "native-plan",
      "--wave",
      "W1",
      "--code",
      "T02",
      "--title",
      "Add module two",
      "--owner",
      "src/two.ts",
      "--depends-on",
      "T01",
      "--verify",
      "node -e \"process.exit(0)\"",
      "--ac",
      "two.ts exists",
    ];
    expect(run(addTaskArgs).status).toBe(0);
    const statusRes = run(["status", "native-plan"]);
    expect(statusRes.status).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as { total: number; frontier: string[]; waves: unknown[] };
    expect(statusJson.total).toBe(2);
    expect(statusJson.waves.length).toBe(2);
    expect(statusJson.frontier).toEqual(["T01"]);
  });

  it("re-captures baseline on re-claim after lease release (retry close-scope guard)", async () => {
    const child = join(root, "mw-child");
    await mkdir(child, { recursive: true });
    initGitRepo(child);
    await writeFile(join(child, "dirty.ts"), "export const x = 1;\n", "utf8");

    const task = {
      urn: "urn:mw:work:test-org/test-repo:retry-plan:W1/T01",
      code: "T01",
      kind: "task",
      title: "Retry baseline task",
      lifecycle: { status: "in_progress", delivery_stage: "assigned", attempts: 0, model_tier: "fast" },
      graph: { depends_on: [] },
      governance: {
        owner_files: ["mw-child/owned.ts"],
        owner_globs: [],
        invariants: [],
        do_not: [],
        risk_tier: "low",
      },
      knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
      verification: {
        acceptance_criteria: ["AC-1"],
        commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
        commit_template: "chore(T01): retry baseline task",
      },
      projections: {
        taskos_code: "T01",
        github_issue_number: null,
        orm_task_code: "",
        external_ref: "",
      },
    } as unknown as import("../src/core/types.js").PlanTaskIR;

    const first = await handleLeaseClaim(store, task, {
      agentRuntime: "test",
      sessionId: "s1",
      repoRoot: root,
    });
    expect(first.ok).toBe(true);
    await releaseTaskLease(store, task.urn, "s1", root);

    // Re-claim (simulates retry after failure): baseline must be fresh, not "".
    const second = await handleLeaseClaim(store, task, {
      agentRuntime: "test",
      sessionId: "s2",
      repoRoot: root,
    });
    expect(second.ok).toBe(true);
    const rows = store.all(
      "SELECT baseline_dirty_json FROM leases WHERE task_urn = ? ORDER BY rowid DESC;",
      task.urn
    ) as Array<{ baseline_dirty_json?: string }>;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const latestBaseline = JSON.parse(rows[0]?.baseline_dirty_json || "[]") as string[];
    expect(latestBaseline.some((f) => f.endsWith("dirty.ts"))).toBe(true);
  });

  it("allows hook-written .plan/** evidence paths and honors baseline for dirty files", () => {
    const allow = [
      ".plan/retry-plan/",
      ".plan/**",
      ".plan/.brain/",
      ".plan/memory/",
      ".plan/evidence/",
    ];
    const hookEvidence = checkOwnerFileScope(
      [
        ".plan/local/repo/evidence/ghost-audit.jsonl",
        ".plan/local/repo/evidence/proofs/proof-1.json",
      ],
      ["compose.yaml"],
      allow,
      []
    );
    expect(hookEvidence.ok).toBe(true);
    expect(hookEvidence.outOfScopeFiles).toEqual([]);

    const withBaseline = checkOwnerFileScope(
      ["pre-existing.ts", "src/relay/new-unowned.ts"],
      ["compose.yaml"],
      allow,
      ["pre-existing.ts"]
    );
    expect(withBaseline.ok).toBe(false);
    expect(withBaseline.outOfScopeFiles).toEqual(["src/relay/new-unowned.ts"]);
  });
});
