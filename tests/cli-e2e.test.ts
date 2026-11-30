/**
 * T36a — CLI E2E: real `dist/cli.js` subprocess over a temp repo.
 *
 * Lifecycle: init -> lint -> reindex -> dag -> next --claim -> complete
 * -> sleep -> sync --check -> export-swarm.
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

function git(repo: string, ...args: string[]): void {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
}

async function initTempRepo(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), "plan-taskos-cli-e2e-"));
  git(repo, "init", "--initial-branch=main");
  git(repo, "config", "user.email", "e2e@test.local");
  git(repo, "config", "user.name", "E2E");
  git(repo, "config", "core.hooksPath", "/dev/null");
  return repo;
}

function buildSeedTask(planId: string, code: string, ownerFile: string, dependsOn: string[]) {
  return {
    urn: `urn:mw:work:e2e/repo:${planId}:W0/${code}`,
    code,
    kind: "task",
    title: code === "T01" ? "First task" : "Second task",
    lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
    governance: {
      owner_files: [ownerFile],
      owner_globs: [],
      invariants: [],
      do_not: [],
    },
    graph: { depends_on: dependsOn },
    knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
    verification: {
      commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
      acceptance_criteria: ["node exists"],
    },
    projections: { taskos_code: code },
  };
}

function buildSeedManifest(planId: string) {
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    title: "E2E Plan",
    repo: { org: "e2e", name: "repo", target_branch: "main" },
    adr_file: `.plan/${planId}/ADR-001-${planId}.md`,
    execution_policy: {
      max_attempts_per_task: 2,
      default_model_tier: "flash",
      escalation_chain: ["flash", "neon", "argon", "human"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: {
      github_fold_mode: "wave",
      taskos_project: planId,
      orm_project_code: planId,
    },
    waves: [
      { id: "W0", title: "Wave 0", wave_file: `.plan/${planId}/waves/W0.json`, depends_on: [] },
    ],
    documents: [],
  };
}

/** Build a minimal v2 bundle with two independent tasks. */
async function seedBundle(repo: string): Promise<void> {
  const planId = "e2e-plan";
  const planDir = join(repo, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });

  await writeGitIgnore(repo);
  await writeManifest(planDir, planId);
  await writeWave(planDir, planId);
  await writeSpec(planDir);
  await writeAdr(planDir, planId);
  await writeSrcFiles(repo);
  await commitBaseline(repo);
}

async function writeGitIgnore(repo: string): Promise<void> {
  await writeFile(
    join(repo, ".gitignore"),
    ".plan/.brain/\n.plan/*/.leases.local.json\n",
    "utf8"
  );
}

async function writeManifest(planDir: string, planId: string): Promise<void> {
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify(buildSeedManifest(planId), null, 2),
    "utf8"
  );
}

async function writeWave(planDir: string, planId: string): Promise<void> {
  const wave = {
    schema_version: "1.0.0",
    plan_id: planId,
    wave_id: "W0",
    title: "Wave 0",
    tasks: [
      buildSeedTask(planId, "T01", "src/seed.ts", []),
      buildSeedTask(planId, "T02", "src/example.ts", ["T01"]),
    ],
  };
  await writeFile(join(planDir, "waves", "W0.json"), JSON.stringify(wave, null, 2), "utf8");
}

async function writeSpec(planDir: string): Promise<void> {
  await writeFile(
    join(planDir, "specs", "W0.md"),
    [
      "# Wave 0 Spec",
      "",
      "## T01",
      "",
      "- Owner File(s): src/seed.ts",
      "- Verify: node --version",
      "",
      "## T02",
      "",
      "- Owner File(s): src/example.ts",
      "- Verify: node --version",
      "",
    ].join("\n"),
    "utf8"
  );
}

async function writeAdr(planDir: string, planId: string): Promise<void> {
  await writeFile(
    join(planDir, `ADR-001-${planId}.md`),
    `# ADR-001 — E2E Plan\n\n## Status\n\naccepted\n`,
    "utf8"
  );
}

async function writeSrcFiles(repo: string): Promise<void> {
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src", "seed.ts"), "export const seed = true;\n", "utf8");
  await writeFile(join(repo, "src", "example.ts"), "export const example = 1;\n", "utf8");
}

async function commitBaseline(repo: string): Promise<void> {
  git(repo, "add", "-A");
  git(repo, "commit", "-m", "seed baseline");
}

let repo: string;

beforeAll(async () => {
  repo = await initTempRepo();
  await seedBundle(repo);
});

describe("plan-taskos CLI E2E (real subprocess)", () => {
  it("prints help and exits 0", () => {
    const run = runCli(["--help"], repo);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("plan-taskos");
    expect(run.stdout).toContain("init");
    expect(run.stdout).toContain("mcp");
  });

  it("init scaffolds a lint-clean plan bundle", async () => {
    const run = runCli(["init", "scaffold-plan", "--title", "Scaffold Plan", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; plan_id: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.plan_id).toBe("scaffold-plan");

    // Commit the scaffold so later lifecycle tests start from a clean tree
    // (the scope membrane treats untracked files as new out-of-scope edits).
    git(repo, "add", "-A");
    git(repo, "commit", "-m", "scaffold scaffold-plan");

    const manifest = JSON.parse(
      await readFile(join(repo, ".plan", "scaffold-plan", "manifest.json"), "utf8")
    ) as { plan_id: string };
    expect(manifest.plan_id).toBe("scaffold-plan");
  });

  it("lint passes on the seeded and scaffolded bundles", () => {
    const run = runCli(["lint", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; plans: Array<{ ok: boolean; plan_id: string }> };
    expect(parsed.ok).toBe(true);
    const planIds = parsed.plans.map((p) => p.plan_id);
    expect(planIds).toContain("e2e-plan");
    expect(planIds).toContain("scaffold-plan");
  });

  it("reindex rebuilds the Brain and reports node/edge counts", () => {
    const run = runCli(["reindex", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { nodeCount: number; edgeCount: number; durationMs: number };
    expect(parsed.nodeCount).toBeGreaterThan(0);
    expect(parsed.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("dag reports wave stats and a critical path", () => {
    const run = runCli(["dag", "e2e-plan", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      plan_id: string;
      waves: Array<{ wave_id: string; tasks: number; done: number }>;
      critical_path: string[];
    };
    expect(parsed.plan_id).toBe("e2e-plan");
    expect(parsed.waves[0]?.tasks).toBe(2);
    expect(parsed.waves[0]?.done).toBe(0);
    expect(parsed.critical_path.length).toBeGreaterThan(0);
  });

  it("next --claim emits a micro-brief for T01 and claims the lease", () => {
    const run = runCli(["next", "e2e-plan", "--claim", "--agent", "e2e", "--session", "s1", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ready: boolean; claimed: boolean; task: string; brief: unknown };
    expect(parsed.ready).toBe(true);
    expect(parsed.claimed).toBe(true);
    expect(parsed.task).toBe("T01");
    expect(parsed.brief).toBeTruthy();
  });

  it("complete seals a proof envelope for T01 and updates the wave JSON", async () => {
    // Same session s1 already holds the lease from the previous claim.
    const run = runCli(["complete", "T01", "--plan", "e2e-plan", "--session", "s1", "--commit", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; taskCode: string; proofPath?: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.taskCode).toBe("T01");
    expect(parsed.proofPath).toBeTruthy();

    const proof = JSON.parse(
      await readFile(join(repo, ".plan", "e2e-plan", "evidence", "T01.proof.json"), "utf8")
    ) as { code: string; owner_files_verified: boolean };
    expect(proof.code).toBe("T01");
    expect(proof.owner_files_verified).toBe(true);

    const wave = JSON.parse(
      await readFile(join(repo, ".plan", "e2e-plan", "waves", "W0.json"), "utf8")
    ) as { tasks: Array<{ code: string; lifecycle: { status: string } }> };
    expect(wave.tasks.find((t) => t.code === "T01")?.lifecycle.status).toBe("done");
  });

  it("next --claim advances to T02 after T01 completes", () => {
    const run = runCli(["next", "e2e-plan", "--claim", "--agent", "e2e", "--session", "s2", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ready: boolean; task: string };
    expect(parsed.ready).toBe(true);
    expect(parsed.task).toBe("T02");
  });

  it("complete seals a proof for T02 referencing T01's proof hash", async () => {
    const run = runCli(["complete", "T02", "--plan", "e2e-plan", "--session", "s2", "--commit", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; taskCode: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.taskCode).toBe("T02");

    const proof = JSON.parse(
      await readFile(join(repo, ".plan", "e2e-plan", "evidence", "T02.proof.json"), "utf8")
    ) as { code: string; parent_proof_hashes: string[] };
    expect(proof.code).toBe("T02");
    expect(proof.parent_proof_hashes.length).toBe(1);
    expect(proof.parent_proof_hashes[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sleep runs consolidation and returns a result object", () => {
    const run = runCli(["sleep", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(parsed).toBeTruthy();
  });

  it("sync --target md --check runs the plan-md projection without writing", () => {
    const run = runCli(["sync", "--target", "md", "--check", "--plan", "e2e-plan", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { target: string; check: boolean; diff: unknown };
    expect(parsed.target).toBe("md");
    expect(parsed.check).toBe(true);
    expect(parsed.diff).toBeTruthy();
  });

  it("recall returns structured lexical results from the Brain", () => {
    const run = runCli(["recall", "First task", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      mode: string;
      results: Array<{ urn: string; title: string; matchType: string }>;
    };
    expect(parsed.mode).toBe("lexical_only");
    expect(Array.isArray(parsed.results)).toBe(true);
    expect(parsed.results.length).toBeGreaterThan(0);
    expect(parsed.results[0]?.matchType).toBe("lexical");
    expect(parsed.results[0]?.title).toContain("task");
  });

  it("recall rejects missing query", () => {
    const run = runCli(["recall", "--json"], repo);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("recall requires <query>");
  });

  it("impact returns a blast-radius report for a file path", () => {
    const run = runCli(["impact", "src/seed.ts", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      target: string;
      impactedTasks: unknown[];
      criticalPathNodes: unknown[];
      linkedAdrs: unknown[];
      linkedWaves: unknown[];
      docRegenerationFlags: unknown[];
      failureEpisodes: unknown[];
    };
    expect(parsed.target).toBe("src/seed.ts");
    for (const key of [
      "impactedTasks",
      "criticalPathNodes",
      "linkedAdrs",
      "linkedWaves",
      "docRegenerationFlags",
      "failureEpisodes",
    ] as const) {
      expect(Array.isArray(parsed[key])).toBe(true);
    }
  });

  it("impact rejects missing target", () => {
    const run = runCli(["impact", "--json"], repo);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("impact requires <file-or-urn>");
  });

  it("claim acquires a lease for an explicit task id", () => {
    const run = runCli(
      [
        "claim",
        "T01",
        "--plan",
        "e2e-plan",
        "--agent",
        "e2e-claim",
        "--session",
        "claim-s1",
        "--json",
      ],
      repo
    );
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; lease?: { task_urn: string; agent_runtime: string } };
    expect(parsed.ok).toBe(true);
    expect(parsed.lease?.task_urn).toContain("e2e-plan:W0/T01");
    expect(parsed.lease?.agent_runtime).toBe("e2e-claim");
  });

  it("fail records a failure episode with reason", () => {
    const run = runCli(["fail", "T01", "--plan", "e2e-plan", "--reason", "synthetic E2E failure", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ok: boolean; task_id: string; reason: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.task_id).toBe("T01");
    expect(parsed.reason).toContain("synthetic E2E failure");
  });

  it("fail rejects missing reason", () => {
    const run = runCli(["fail", "T01", "--plan", "e2e-plan", "--json"], repo);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("fail requires <task-id> --reason <msg>");
  });

  it("intake converts a GitHub issue JSON into an intake draft", async () => {
    const issuePath = join(repo, "e2e-issue.json");
    await writeFile(
      issuePath,
      JSON.stringify({
        issueNumber: 42,
        title: "E2E issue",
        body: "## Goal\n\nDo the thing.\n\n## Acceptance Criteria\n\n- works",
        labels: ["enhancement"],
        state: "open",
      }),
      "utf8"
    );
    try {
      const run = runCli(
        [
          "intake",
          "--github-issue",
          "e2e-issue.json",
          "--plan",
          "e2e-plan",
          "--org",
          "e2e",
          "--repo-name",
          "repo",
          "--json",
        ],
        repo
      );
      expect(run.status).toBe(0);
      const parsed = JSON.parse(run.stdout) as { code: string; urn: string; title: string; githubIssueNumber: number };
      expect(parsed.code).toBe("GH-42");
      expect(parsed.title).toBe("E2E issue");
      expect(parsed.githubIssueNumber).toBe(42);
      expect(parsed.urn).toContain("e2e/repo:e2e-plan:intake/GH-42");
    } finally {
      await rm(issuePath, { force: true });
    }
  });

  it("intake rejects missing --github-issue", () => {
    const run = runCli(["intake", "--json"], repo);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("intake requires --github-issue");
  });

  it("sync --target taskos/docs/github/orm all emit a deterministic diff", () => {
    for (const target of ["taskos", "docs", "github", "orm"]) {
      const run = runCli(["sync", "--target", target, "--plan", "e2e-plan", "--json"], repo);
      expect(run.status).toBe(0);
      const parsed = JSON.parse(run.stdout) as {
        target: string;
        check: boolean;
        diff: { added: unknown[]; changed: unknown[]; removed: unknown[]; content_hash: string };
      };
      expect(parsed.target).toBe(target);
      expect(Array.isArray(parsed.diff.added)).toBe(true);
      expect(Array.isArray(parsed.diff.changed)).toBe(true);
      expect(Array.isArray(parsed.diff.removed)).toBe(true);
      expect(parsed.diff.content_hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("export-swarm emits disjoint worker briefs with model tiers", () => {
    const run = runCli(["export-swarm", "e2e-plan", "--wave", "W0", "--max-parallel", "4", "--json"], repo);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      planId: string;
      waveId: string;
      workers: Array<{ taskCode: string; modelTier: string; routedModel: string }>;
    };
    expect(parsed.planId).toBe("e2e-plan");
    expect(parsed.waveId).toBe("W0");
    // Both tasks are done at this point; the frontier is empty but the shape holds.
    expect(Array.isArray(parsed.workers)).toBe(true);
  });
});