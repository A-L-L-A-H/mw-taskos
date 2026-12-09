/**
 * Unit & subprocess coverage for CLI help formatting, verifier plan checks, and drift utilities.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { printCommandHelp, printHelp } from "../src/cli-help.js";
import { checkPlans } from "../src/runner/verifier/plans.js";
import { git, readJson } from "../src/runner/verifier/drift-util.js";
import { initFixtureRepo } from "./helpers/git-fixture.js";

const ROOT = resolve(import.meta.dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");

describe("CLI help & command dispatch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("printHelp and printCommandHelp emit structured usage across core commands", () => {
    const chunks: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      chunks.push(String(chunk));
      return true;
    });

    printHelp();
    const globalOut = chunks.join("");
    expect(globalOut).toContain("plan-taskos <command>");
    expect(globalOut).toContain("lease [list|reap]");
    expect(globalOut).toContain("verify-workspace");

    for (const cmd of ["lint", "doctor", "setup", "serve", "next", "complete", "swarm", "unknown-cmd"]) {
      chunks.length = 0;
      printCommandHelp(cmd);
      const out = chunks.join("");
      expect(out).toContain("plan-taskos");
    }
  });

  it("real CLI subprocess handles per-command --help and unknown commands cleanly", () => {
    for (const args of [["lint", "--help"], ["doctor", "--help"], ["lease", "--help"]]) {
      const res = spawnSync(process.execPath, [CLI, ...args], {
        cwd: ROOT,
        encoding: "utf8",
        windowsHide: true,
        timeout: 20_000,
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain("plan-taskos");
    }

    const unknown = spawnSync(process.execPath, [CLI, "definitely-not-a-command"], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("unknown command");
  });
});

describe("runner/verifier/plans & drift-util", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length > 0) {
      await rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  async function seedPlan(repo: string, tasks: Array<{ code: string; owner: string; deps: string[] }>) {
    const planDir = join(repo, ".plan", "p1");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await mkdir(join(planDir, "specs"), { recursive: true });
    await writeFile(join(planDir, "ADR-001-p1.md"), "# ADR\n", "utf8");
    await writeFile(join(planDir, "specs", "W0.md"), "# W0\n", "utf8");
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "p1",
        title: "Plan 1",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/p1/ADR-001-p1.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "p1", orm_project_code: "p1" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/p1/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8",
    );
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "p1",
        wave_id: "W0",
        title: "Wave 0",
        tasks: tasks.map((t) => ({
          urn: `urn:mw:work:org/repo:p1:W0/${t.code}`,
          code: t.code,
          kind: "task",
          title: `Task ${t.code}`,
          lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
          governance: { owner_files: [t.owner] },
          graph: { depends_on: t.deps },
          knowledge: { spec_files: [] },
          verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
          projections: { taskos_code: t.code },
        })),
      }),
      "utf8",
    );
  }

  it("checkPlans passes clean disjoint acyclic plan and catches conflicts & cycles", async () => {
    const repo = await mkdtemp(join(tmpdir(), "taskos-plans-check-"));
    dirs.push(repo);
    initFixtureRepo(repo);

    await seedPlan(repo, [
      { code: "T01", owner: "src/a.ts", deps: [] },
      { code: "T02", owner: "src/b.ts", deps: ["T01"] },
    ]);
    const clean = await checkPlans(repo, "p1");
    expect(clean.every((c) => c.ok)).toBe(true);
    expect(clean.some((c) => c.name === "plan:p1:ownership" && c.detail === "disjoint")).toBe(true);
    expect(clean.some((c) => c.name === "plan:p1:cycles" && c.detail === "acyclic")).toBe(true);

    // Introduce both an independent ownership collision (T01/T02) and a dependency cycle (T03/T04).
    await seedPlan(repo, [
      { code: "T01", owner: "src/shared.ts", deps: [] },
      { code: "T02", owner: "src/shared.ts", deps: [] },
      { code: "T03", owner: "src/c.ts", deps: ["T04"] },
      { code: "T04", owner: "src/d.ts", deps: ["T03"] },
    ]);
    const broken = await checkPlans(repo);
    expect(broken.some((c) => c.name === "plan:p1:ownership:conflict" && !c.ok)).toBe(true);
    expect(broken.some((c) => c.name === "plan:p1:cycles" && !c.ok)).toBe(true);
  });

  it("drift-util git and readJson handle valid, missing, and failing inputs", async () => {
    const repo = await mkdtemp(join(tmpdir(), "taskos-drift-util-"));
    dirs.push(repo);
    initFixtureRepo(repo);

    expect(git(repo, "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(() => git(repo, "rev-parse", "--verify", "does-not-exist")).toThrow();

    await writeFile(join(repo, "ok.json"), '{"x":42}', "utf8");
    await writeFile(join(repo, "bad.json"), "{bad", "utf8");
    expect(readJson<{ x: number }>(join(repo, "ok.json"))).toEqual({ x: 42 });
    expect(readJson(join(repo, "bad.json"))).toBeNull();
    expect(readJson(join(repo, "missing.json"))).toBeNull();
  });
});
