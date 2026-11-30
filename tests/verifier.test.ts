import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { runCompositeVerifier, formatVerifierOutput } from "../src/runner/verifier.js";

describe("runner/verifier: runCompositeVerifier and formatVerifierOutput", () => {
  let store: BrainStorageDriver;
  let dbPath: string;
  let tempRepoRoot: string;
  const PLAN_ID = "test-plan";

  beforeEach(async () => {
    tempRepoRoot = await mkdtemp(join(tmpdir(), "plan-taskos-test-repo-"));
    await initializeTestRepo(tempRepoRoot);

    // Create brain DB at the expected location
    const brainDir = join(tempRepoRoot, ".plan", ".brain");
    await mkdir(brainDir, { recursive: true });
    dbPath = join(brainDir, "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    try { await rm(dbPath, { force: true }); } catch (e) { void e; }
    try { await rm(tempRepoRoot, { recursive: true, force: true }); } catch (e) { void e; }
  });

  async function initializeTestRepo(repoPath: string) {
    const { execSync } = await import("node:child_process");
    execSync("git init", { cwd: repoPath, encoding: "utf8" });
    execSync("git config user.name 'Test User'", { cwd: repoPath, encoding: "utf8" });
    execSync("git config user.email 'test@example.com'", { cwd: repoPath, encoding: "utf8" });
    execSync('git config core.hooksPath /dev/null', { cwd: repoPath, encoding: "utf8" });
    execSync("git checkout -b dev", { cwd: repoPath, encoding: "utf8" });

    // workspace.json at repo root - use the structure verifier expects (camelCase keys, per-repo defaultBranch)
    const workspaceManifest = {
      schemaVersion: "1.1.0",
      workspace: "moonwitness",
      organization: "A-L-L-A-H",
      repositories: [
        { name: "mw-taskos", github: "A-L-L-A-H/mw-taskos", port: 4550, defaultBranch: "dev" },
        { name: "mw-xv", github: "A-L-L-A-H/mw-xv", port: 3000, defaultBranch: "dev" },
      ],
    };
    await writeFile(join(repoPath, "workspace.json"), JSON.stringify(workspaceManifest, null, 2), "utf8");

    // mw-taskos subdir
    const taskosDir = join(repoPath, "mw-taskos");
    await mkdir(taskosDir, { recursive: true });
    execSync("git init", { cwd: taskosDir, encoding: "utf8" });
    execSync("git config user.name 'Test User'", { cwd: taskosDir, encoding: "utf8" });
    execSync("git config user.email 'test@example.com'", { cwd: taskosDir, encoding: "utf8" });
    execSync('git config core.hooksPath /dev/null', { cwd: taskosDir, encoding: "utf8" });
    execSync("git checkout -b dev", { cwd: taskosDir, encoding: "utf8" });
    execSync("git remote add origin https://github.com/A-L-L-A-H/mw-taskos.git", { cwd: taskosDir, encoding: "utf8" });

    // package.json
    await writeFile(join(taskosDir, "package.json"), JSON.stringify({
      name: "mw-taskos",
      version: "1.0.0",
      scripts: { test: "vitest run", typecheck: "tsc --noEmit" },
    }), "utf8");

    // bun.lock (lockfile)
    await writeFile(join(taskosDir, "bun.lock"), "lockfile v1\n", "utf8");

    // README.md with required sections
    await writeFile(join(taskosDir, "README.md"), `# mw-taskos

## What it does
TaskOS CLI.

## Quick start
bun install

## Verify
bun test

## Notes
None
`, "utf8");

    // .github/workflows/ci.yml with gitleaks
    await mkdir(join(taskosDir, ".github", "workflows"), { recursive: true });
    await writeFile(join(taskosDir, ".github", "workflows", "ci.yml"), `
name: CI
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: bun test
`, "utf8");

    // LICENSE, CONTRIBUTING, SECURITY, .env.example, .gitignore
    await writeFile(join(taskosDir, "LICENSE"), "MIT\n", "utf8");
    await writeFile(join(taskosDir, "CONTRIBUTING.md"), "# Contributing\n", "utf8");
    await writeFile(join(taskosDir, "SECURITY.md"), "# Security\n", "utf8");
    await writeFile(join(taskosDir, ".env.example"), "# env\n", "utf8");
    await writeFile(join(taskosDir, ".gitignore"), "node_modules\n", "utf8");

    // Initial commit
    execSync("git add -A", { cwd: taskosDir, encoding: "utf8" });
    execSync('git commit -m "initial"', { cwd: taskosDir, encoding: "utf8" });

    // mw-xv subdir (minimal)
    const xvDir = join(repoPath, "mw-xv");
    await mkdir(xvDir, { recursive: true });
    execSync("git init", { cwd: xvDir, encoding: "utf8" });
    execSync("git config user.name 'Test User'", { cwd: xvDir, encoding: "utf8" });
    execSync("git config user.email 'test@example.com'", { cwd: xvDir, encoding: "utf8" });
    execSync('git config core.hooksPath /dev/null', { cwd: xvDir, encoding: "utf8" });
    execSync("git checkout -b dev", { cwd: xvDir, encoding: "utf8" });
    execSync("git remote add origin https://github.com/A-L-L-A-H/mw-xv.git", { cwd: xvDir, encoding: "utf8" });

    await writeFile(join(xvDir, "package.json"), JSON.stringify({
      name: "mw-xv",
      version: "1.0.0",
      scripts: { test: "vitest run" },
    }), "utf8");
    await writeFile(join(xvDir, "bun.lock"), "lockfile v1\n", "utf8");
    await writeFile(join(xvDir, "README.md"), `# mw-xv

## What it does
XV app.

## Quick start
bun install

## Verify
bun test on port 3000

## Notes
None
`, "utf8");
    await mkdir(join(xvDir, ".github", "workflows"), { recursive: true });
    await writeFile(join(xvDir, ".github", "workflows", "ci.yml"), `
name: CI
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: bun test
`, "utf8");
    await writeFile(join(xvDir, "LICENSE"), "MIT\n", "utf8");
    await writeFile(join(xvDir, "CONTRIBUTING.md"), "# Contributing\n", "utf8");
    await writeFile(join(xvDir, "SECURITY.md"), "# Security\n", "utf8");
    await writeFile(join(xvDir, ".env.example"), "# env\n", "utf8");
    await writeFile(join(xvDir, ".gitignore"), "node_modules\n", "utf8");
    execSync("git add -A", { cwd: xvDir, encoding: "utf8" });
    execSync('git commit -m "initial"', { cwd: xvDir, encoding: "utf8" });

    // Root CI templates
    const templatesDir = join(repoPath, ".github", "workflow-templates");
    await mkdir(templatesDir, { recursive: true });
    await writeFile(join(templatesDir, "ci-bun.yml"), `
name: CI (Bun)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: bun audit --audit-level high
`, "utf8");
    await writeFile(join(templatesDir, "ci-go.yml"), `
name: CI (Go)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - uses: securego/gosec@master
      - run: govulncheck ./...
`, "utf8");
    await writeFile(join(templatesDir, "ci-rust.yml"), `
name: CI (Rust)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: cargo audit
`, "utf8");

    // Additional CI templates required by verifier
    await writeFile(join(templatesDir, "ci-python.yml"), `
name: CI (Python)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: pip-audit
      - run: bandit -r .
`, "utf8");
    await writeFile(join(templatesDir, "ci-expo.yml"), `
name: CI (Expo)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
      - run: npm audit
`, "utf8");
    await writeFile(join(templatesDir, "ci-data.yml"), `
name: CI (Data)
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@v2
`, "utf8");
  }

  it("runCompositeVerifier passes on a clean workspace with all required files", async () => {
    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(true);
    expect(result.summary.failed).toBe(0);
    // Should have checks for branch, remote, readme, port, hygiene, CI, lockfiles, plans, leases, protected, brain
    expect(result.checks.length).toBeGreaterThan(20);
  });

  it("runCompositeVerifier fails when mw-taskos branch is not allowed prefix", async () => {
    const { execSync } = await import("node:child_process");
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    execSync("git checkout -b bad-branch", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot, strict: true });
    expect(result.ok).toBe(false);
    const branchFail = result.checks.find(c => c.name.includes(":branch") && !c.ok);
    expect(branchFail).toBeDefined();
    expect(branchFail?.detail).toContain("bad-branch != manifest dev");
  });

  it("runCompositeVerifier fails when remote URL does not match manifest", async () => {
    const { execSync } = await import("node:child_process");
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    // Change origin URL to differ from manifest
    execSync("git remote set-url origin https://github.com/other/repo.git", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const remoteFail = result.checks.find(c => c.name.includes(":remote") && !c.ok);
    expect(remoteFail).toBeDefined();
  });

  it("runCompositeVerifier warns on missing README sections", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    await writeFile(join(taskosDir, "README.md"), `# mw-taskos\n\n## What it does\nTaskOS\n`, "utf8");
    const { execSync } = await import("node:child_process");
    execSync("git add README.md && git commit -m \"trim readme\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    const missingSection = result.checks.find(c => c.name.includes("readme-section") && !c.ok);
    expect(missingSection).toBeDefined();
    expect(missingSection?.severity).toBe("warning");
  });

  it("runCompositeVerifier fails when CI workflow missing gitleaks", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    await writeFile(join(taskosDir, ".github", "workflows", "ci.yml"), `
name: CI
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: bun test
`, "utf8");
    const { execSync } = await import("node:child_process");
    execSync("git add .github/workflows/ci.yml && git commit -m \"remove gitleaks\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const gitleaksFail = result.checks.find(c => c.name.includes(":ci-security") && !c.ok);
    expect(gitleaksFail).toBeDefined();
  });

  it("runCompositeVerifier fails when repo has nested .plan directory", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    await mkdir(join(taskosDir, ".plan"), { recursive: true });
    // Add a file so git tracks the directory
    await writeFile(join(taskosDir, ".plan", "dummy.txt"), "dummy", "utf8");
    const { execSync } = await import("node:child_process");
    execSync("git add .plan && git commit -m \"add nested plan\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const planFail = result.checks.find(c => c.name.includes(":forbidden-plan") && !c.ok);
    expect(planFail).toBeDefined();
  });

  it("runCompositeVerifier fails when repo has tracked binary", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    await writeFile(join(taskosDir, "some.exe"), "binary", "utf8");
    const { execSync } = await import("node:child_process");
    execSync("git add some.exe && git commit -m \"add binary\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const binaryFail = result.checks.find(c => c.name.includes(":tracked-binary:") && !c.ok);
    expect(binaryFail).toBeDefined();
  });

  it("runCompositeVerifier fails when lockfile is missing", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    const { execSync } = await import("node:child_process");
    execSync("git rm bun.lock", { cwd: taskosDir, encoding: "utf8" });
    execSync("git commit -m \"remove lockfile\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const lockFail = result.checks.find(c => c.name.includes(":lockfile:") && !c.ok);
    expect(lockFail).toBeDefined();
  });

  it("runCompositeVerifier fails when forbidden agent config present", async () => {
    const taskosDir = join(tempRepoRoot, "mw-taskos");
    await writeFile(join(taskosDir, "AGENTS.md"), "# agents\n", "utf8");
    const { execSync } = await import("node:child_process");
    execSync("git add AGENTS.md && git commit -m \"add agents\"", { cwd: taskosDir, encoding: "utf8" });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const agentFail = result.checks.find(c => c.name.includes(":forbidden-agent-config:AGENTS.md") && !c.ok);
    expect(agentFail).toBeDefined();
  });

  it("runCompositeVerifier fails on duplicate ports in manifest", async () => {
    const badManifest = {
      schemaVersion: "1.1.0",
      workspace: "moonwitness",
      organization: "A-L-L-A-H",
      repositories: [
        { name: "mw-taskos", github: "A-L-L-A-H/mw-taskos", port: 4550, defaultBranch: "dev" },
        { name: "mw-xv", github: "A-L-L-A-H/mw-xv", port: 4550, defaultBranch: "dev" },
      ],
    };
    await writeFile(join(tempRepoRoot, "workspace.json"), JSON.stringify(badManifest, null, 2), "utf8");

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    expect(result.ok).toBe(false);
    const dupFail = result.checks.find(c => c.name === "workspace:duplicate-port" && !c.ok);
    expect(dupFail).toBeDefined();
    expect(dupFail?.detail).toContain("4550 used by mw-taskos, mw-xv");
  });

  it("formatVerifierOutput produces readable text output", async () => {
    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    const output = formatVerifierOutput(result, false);
    expect(output).toContain("PASS");
    expect(output).toContain("Summary:");
    expect(output).toContain("passed");
  });

  it("formatVerifierOutput produces valid JSON when json=true", async () => {
    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    const output = formatVerifierOutput(result, true);
    const parsed = JSON.parse(output);
    expect(parsed).toHaveProperty("ok");
    expect(parsed).toHaveProperty("checks");
    expect(parsed).toHaveProperty("summary");
  });

  it("checkLeases reports stale leases when expires_at is in the past", async () => {
    // Insert a stale lease directly
    store.transactionImmediate((tx) => {
      tx.run(
        `INSERT INTO leases (task_urn, agent_runtime, session_id, acquired_at, expires_at, released)
         VALUES (?, ?, ?, ?, ?, ?);`,
        "urn:mw:work:test/test:test-plan:W1/T01",
        "test",
        "test-session",
        new Date().toISOString(),
        new Date(Date.now() - 10000).toISOString(),
        0
      );
    });

    const result = await runCompositeVerifier({ repoRoot: tempRepoRoot });
    const staleLease = result.checks.find(c => c.name === "brain:stale-leases" && !c.ok);
    expect(staleLease).toBeDefined();
    expect(staleLease?.detail).toContain("1 stale/expired lease(s)");
  });
});