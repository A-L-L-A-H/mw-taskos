/**
 * T37 — CLI E2E: `block` persists task state and `verify` compares each
 * command against its own expected exit code.
 *
 * Covers two regressions:
 *   - `block` used to report `ok: true` without writing anything, so the
 *     blocked task stayed in the frontier and was handed out again.
 *   - `verify` compared every result against the *first* command's expected
 *     exit code and accepted exit code 0 unconditionally, so a negative
 *     check (expected_exit_code != 0) could never fail.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { mkdtemp, writeFile, mkdir, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const CLI_PATH = join(__dirname, "..", "dist", "cli.js");

interface CliRun {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(args: readonly string[], cwd: string): CliRun {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function git(repo: string, ...args: readonly string[]): void {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
}

interface TaskFixture {
  readonly code: string;
  readonly status: string;
  readonly commands: ReadonlyArray<{ cmd: string; expected_exit_code: number }>;
  readonly dependsOn: readonly string[];
}

function buildWavePayload(planId: string, tasks: readonly TaskFixture[]): Record<string, unknown> {
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    wave_id: "W0",
    title: "Wave 0",
    tasks: tasks.map((t) => ({
      urn: `urn:mw:work:e2e/repo:${planId}:W0/${t.code}`,
      code: t.code,
      kind: "task",
      title: `Task ${t.code}`,
      lifecycle: { status: t.status, delivery_stage: "local", attempts: 0 },
      governance: { owner_files: [`src/${t.code.toLowerCase()}.ts`], owner_globs: [], invariants: [], do_not: [] },
      graph: { depends_on: [...t.dependsOn] },
      knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
      verification: {
        commands: t.commands.map((c) => ({ cmd: c.cmd, expected_exit_code: c.expected_exit_code })),
        acceptance_criteria: [`${t.code} exits as specified`],
      },
      projections: { taskos_code: t.code },
    })),
  };
}

async function seedPlan(repo: string, planId: string, tasks: readonly TaskFixture[]): Promise<void> {
  const planDir = join(repo, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await writeFile(join(repo, ".gitignore"), ".plan/.brain/\n.plan/*/.leases.local.json\n", "utf8");

  const manifest = {
    schema_version: "1.0.0",
    plan_id: planId,
    title: "Block Verify Plan",
    repo: { org: "e2e", name: "repo", target_branch: "main" },
    adr_file: `.plan/${planId}/ADR-001-${planId}.md`,
    execution_policy: {
      max_attempts_per_task: 2,
      default_model_tier: "flash",
      escalation_chain: ["flash", "neon", "argon", "human"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: { github_fold_mode: "wave", taskos_project: planId, orm_project_code: planId },
    waves: [{ id: "W0", title: "Wave 0", wave_file: `.plan/${planId}/waves/W0.json`, depends_on: [] }],
    documents: [],
  };
  await writeFile(join(planDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(
    join(planDir, "waves", "W0.json"),
    JSON.stringify(buildWavePayload(planId, tasks), null, 2),
    "utf8"
  );
  const specLines = tasks.map(
    (t) => `## ${t.code}\n\n- Verify: ${t.commands.map((c) => c.cmd).join(" && ")}\n`
  );
  await writeFile(join(planDir, "specs", "W0.md"), `# Wave 0 Spec\n\n${specLines.join("\n")}`, "utf8");
  await writeFile(
    join(planDir, `ADR-001-${planId}.md`),
    `# ADR-001 — Block Verify Plan\n\n## Status\n\naccepted\n`,
    "utf8"
  );

  await mkdir(join(repo, "src"), { recursive: true });
  for (const t of tasks) {
    const fileName = `${t.code.toLowerCase()}.ts`;
    await writeFile(join(repo, "src", fileName), `export const ${t.code.toLowerCase()} = true;\n`, "utf8");
  }

  git(repo, "add", "-A");
  git(repo, "commit", "-m", "seed baseline");
}

let repo: string;

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "plan-taskos-block-verify-"));
  git(repo, "init", "--initial-branch=main");
  git(repo, "config", "user.email", "e2e@test.local");
  git(repo, "config", "user.name", "E2E");
  git(repo, "config", "core.hooksPath", "/dev/null");

  await seedPlan(repo, "block-plan", [
    {
      code: "T01",
      status: "todo",
      commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
      dependsOn: [],
    },
    {
      code: "T02",
      status: "todo",
      commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
      dependsOn: [],
    },
  ]);

  await seedPlan(repo, "verify-plan", [
    {
      code: "V01",
      status: "todo",
      commands: [
        { cmd: "node -e \"process.exit(3)\"; exit $LASTEXITCODE", expected_exit_code: 3 },
        { cmd: "node -e \"process.exit(1)\"; exit $LASTEXITCODE", expected_exit_code: 1 },
      ],
      dependsOn: [],
    },
    {
      code: "V02",
      status: "todo",
      commands: [{ cmd: "node -e \"process.exit(0)\"; exit $LASTEXITCODE", expected_exit_code: 1 }],
      dependsOn: [],
    },
    {
      code: "V03",
      status: "todo",
      commands: [{ cmd: "node -e \"process.exit(2)\"; exit $LASTEXITCODE", expected_exit_code: 0 }],
      dependsOn: [],
    },
  ]);
});

describe("plan-taskos block persists blocked state", () => {
  it("writes status blocked to the wave JSON", async () => {
    const run = runCli(["block", "T01", "--plan", "block-plan", "--reason", "needs owner input", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; task_id: string; blocked: boolean; reason: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.task_id).toBe("T01");
    expect(parsed.blocked).toBe(true);
    expect(parsed.reason).toBe("needs owner input");

    const wave = JSON.parse(
      await readFile(join(repo, ".plan", "block-plan", "waves", "W0.json"), "utf8")
    ) as { tasks: Array<{ code: string; lifecycle: { status: string } }> };
    expect(wave.tasks.find((t) => t.code === "T01")?.lifecycle.status).toBe("blocked");
    expect(wave.tasks.find((t) => t.code === "T02")?.lifecycle.status).toBe("todo");
  });

  it("removes the blocked task from the dag frontier", () => {
    const run = runCli(["dag", "block-plan", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { frontier: Array<{ code: string }> };
    const codes = parsed.frontier.map((n) => n.code);
    expect(codes).not.toContain("T01");
    expect(codes).toContain("T02");
  });

  it("never hands a blocked task to next --claim", () => {
    const run = runCli(["next", "block-plan", "--claim", "--agent", "e2e", "--session", "s-block", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ready: boolean; task: string };
    expect(parsed.ready).toBe(true);
    expect(parsed.task).toBe("T02");
  });

  it("fails when no reason is supplied", () => {
    const run = runCli(["block", "T02", "--plan", "block-plan", "--json"], repo);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("block requires");
  });
});

describe("plan-taskos verify compares each command with its own expected exit code", () => {
  it("passes when every command exits with its own expected code", () => {
    const run = runCli(["verify", "V01", "--plan", "verify-plan", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; results: Array<{ exitCode: number }> };
    expect(parsed.ok).toBe(true);
    expect(parsed.results.map((r) => r.exitCode)).toEqual([3, 1]);
  });

  it("fails when a command exits 0 but a non-zero code was expected", () => {
    const run = runCli(["verify", "V02", "--plan", "verify-plan", "--json"], repo);
    expect(run.status).toBe(1);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; results: Array<{ exitCode: number }> };
    expect(parsed.ok).toBe(false);
    expect(parsed.results[0]?.exitCode).toBe(0);
  });

  it("fails when a command exits with an unexpected code", () => {
    const run = runCli(["verify", "V03", "--plan", "verify-plan", "--json"], repo);
    expect(run.status).toBe(1);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; results: Array<{ exitCode: number }> };
    expect(parsed.ok).toBe(false);
    expect(parsed.results[0]?.exitCode).toBe(2);
  });
});

describe("plan-taskos complete --commit enforces owner_files scope membrane", () => {
  it("rejects out-of-scope edits with SCOPE_VIOLATION and commits only owned files once cleaned", async () => {
    const roguePath = join(repo, "src", "unowned-rogue.ts");
    const ownedPath = join(repo, "src", "t02.ts");
    await writeFile(ownedPath, "export const t02 = 'updated';\n", "utf8");
    await writeFile(roguePath, "export const rogue = true;\n", "utf8");

    const blockedRun = runCli(
      ["complete", "T02", "--plan", "block-plan", "--session", "s-block", "--commit", "--json"],
      repo
    );
    expect(blockedRun.status).toBe(1);
    const blockedParsed = JSON.parse(blockedRun.stdout) as { ok: boolean; error?: string };
    expect(blockedParsed.ok).toBe(false);
    expect(blockedParsed.error).toBe("SCOPE_VIOLATION");

    await rm(roguePath, { force: true });

    const cleanRun = runCli(
      ["complete", "T02", "--plan", "block-plan", "--session", "s-block", "--commit", "--json"],
      repo
    );
    expect(cleanRun.status).toBe(0);
    const cleanParsed = JSON.parse(cleanRun.stdout) as { ok: boolean; commitSha?: string };
    expect(cleanParsed.ok).toBe(true);
    expect(cleanParsed.commitSha).toMatch(/^[0-9a-f]{40}$/);
  });
});
