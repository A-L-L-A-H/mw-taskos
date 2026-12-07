/**
 * Focused CLI authoring tests: init/wave/task/compile-spec without external glue.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initFixtureRepo } from "./helpers/git-fixture.js";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");

function run(repo: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("native CLI authoring", () => {
  it("init/wave/task produce a schema-valid WorkGraph bundle", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-authoring-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, "init", "authoring-demo", "--title", "Authoring Demo", "--json").status).toBe(0);
      const wave = run(
        repo,
        "wave",
        "add",
        "authoring-demo",
        "--id",
        "W1",
        "--title",
        "Wave 1",
        "--json",
      );
      expect(wave.status).toBe(0);
      expect(JSON.parse(wave.stdout).wave_id).toBe("W1");
      const task = run(
        repo,
        "task",
        "add",
        "authoring-demo",
        "--wave",
        "W1",
        "--code",
        "T01",
        "--title",
        "Add file",
        "--owner",
        "src/a.ts",
        "--verify",
        "node -e \"process.exit(0)\"",
        "--ac",
        "src/a.ts verified cleanly",
        "--json",
      );
      expect(task.status).toBe(0);
      expect(JSON.parse(task.stdout).ok).toBe(true);
      expect(readFileSync(join(repo, ".plan/authoring-demo/specs/W1.md"), "utf8")).toContain("## T01 - Add file");
      expect(run(repo, "lint", "authoring-demo", "--json").status).toBe(0);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("compile-spec builds a valid WorkGraph bundle from a blueprint JSON", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-compile-spec-"));
    try {
      initFixtureRepo(repo);
      const blueprintPath = join(repo, "blueprint.json");
      writeFileSync(
        blueprintPath,
        JSON.stringify(
          {
            plan_id: "compiled-demo",
            title: "Compiled Demo",
            waves: [
              {
                id: "W1",
                title: "Foundations",
                tasks: [
                  {
                    code: "T01",
                    title: "Scaffold module",
                    owner_files: ["src/core/sample.ts"],
                    verify: ["node -e \"process.exit(0)\""],
                    acceptance_criteria: ["sample module compiles cleanly"],
                  },
                ],
              },
            ],
          },
          null,
          2,
        ),
        "utf8",
      );
      const compiled = run(repo, "compile-spec", "--from", "blueprint.json", "--json");
      expect(compiled.status).toBe(0);
      const parsed = JSON.parse(compiled.stdout) as { ok: boolean; plan_id: string; waves: number; tasks: number };
      expect(parsed.ok).toBe(true);
      expect(parsed.plan_id).toBe("compiled-demo");
      expect(parsed.waves).toBe(1);
      expect(parsed.tasks).toBe(1);
      expect(readFileSync(join(repo, ".plan/compiled-demo/specs/W1.md"), "utf8")).toContain("## T01 - Scaffold module");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("status reports JSON and text summaries and errors on unknown plan", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-status-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, "init", "status-demo", "--title", "Status Demo", "--json").status).toBe(0);
      expect(run(repo, "wave", "add", "status-demo", "--id", "W1", "--title", "Wave 1", "--json").status).toBe(0);
      expect(
        run(
          repo,
          "task",
          "add",
          "status-demo",
          "--wave",
          "W1",
          "--code",
          "T01",
          "--title",
          "First",
          "--owner",
          "src/a.ts,src/b.ts,src/c.ts,src/d.ts",
          "--inv",
          "INV-1=must hold",
          "--do-not",
          "never touch docs",
          "--tier",
          "standard",
          "--risk",
          "R2",
          "--verify",
          "node -e \"process.exit(0)\"",
          "--json",
        ).status,
      ).toBe(0);

      const waveJson = JSON.parse(readFileSync(join(repo, ".plan/status-demo/waves/W1.json"), "utf8")) as {
        tasks: Array<{
          governance: { owner_files: string[]; owner_globs: string[]; invariants: Array<{ id: string }>; do_not: string[] };
          lifecycle: { model_tier: string; risk_tier: string };
        }>;
      };
      expect(waveJson.tasks[0]?.governance.owner_files).toHaveLength(3);
      expect(waveJson.tasks[0]?.governance.owner_globs).toContain("src/d.ts");
      expect(waveJson.tasks[0]?.governance.invariants[0]?.id).toBe("INV-1");
      expect(waveJson.tasks[0]?.governance.do_not).toContain("never touch docs");
      expect(waveJson.tasks[0]?.lifecycle.model_tier).toBe("standard");
      expect(waveJson.tasks[0]?.lifecycle.risk_tier).toBe("R2");

      const statusJson = run(repo, "status", "status-demo", "--json");
      expect(statusJson.status).toBe(0);
      const parsed = JSON.parse(statusJson.stdout) as { plan_id: string; total: number; done: number; frontier: string[] };
      expect(parsed.plan_id).toBe("status-demo");
      expect(parsed.total).toBe(1);
      expect(parsed.done).toBe(0);
      expect(parsed.frontier).toContain("T01");

      const statusText = run(repo, "status", "status-demo");
      expect(statusText.status).toBe(0);
      expect(statusText.stdout).toContain("status-demo: 0/1");

      const missing = run(repo, "status", "does-not-exist", "--json");
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain("plan not found: does-not-exist");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("wave add rejects duplicates and compile-spec rejects missing --from", () => {
    const repo = mkdtempSync(join(tmpdir(), "taskos-authoring-err-"));
    try {
      initFixtureRepo(repo);
      expect(run(repo, "init", "err-demo", "--title", "Err Demo", "--json").status).toBe(0);
      expect(run(repo, "wave", "add", "err-demo", "--id", "W1", "--json").status).toBe(0);
      const dupWave = run(repo, "wave", "add", "err-demo", "--id", "W1", "--json");
      expect(dupWave.status).toBe(1);
      expect(dupWave.stderr).toContain("wave already exists: W1");

      const noFrom = run(repo, "compile-spec", "--json");
      expect(noFrom.status).toBe(1);
      expect(noFrom.stderr).toContain("compile-spec requires --from");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
