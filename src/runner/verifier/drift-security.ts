/**
 * Drift Security Checks — forbidden patterns (Rules 2, 5, 7, 8) and CI workflows.
 */

import { join, extname } from "node:path";
import { stat, readdir, readFile } from "node:fs/promises";
import type { VerifierCheck } from "./types.js";
import { git } from "./drift-util.js";

export async function checkForbiddenPatterns(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  checks.push(...(await checkNoNestedPlan(repoPath, name)));
  checks.push(...(await checkAgentConfigs(repoPath, name)));
  checks.push(...(await checkTrackedBinaries(repoPath, name)));
  checks.push(...(await checkWorktrees(repoPath, name)));

  return checks;
}

async function checkNoNestedPlan(
  repoPath: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  try {
    await stat(join(repoPath, ".plan"));
    checks.push({
      name: `${name}:forbidden-plan`,
      ok: false,
      detail: ".plan/ is forbidden inside repo (Rule 2); use /repo/.plan/",
      severity: "error",
      repo: name,
    });
  } catch {
    checks.push({
      name: `${name}:forbidden-plan`,
      ok: true,
      detail: "no nested .plan",
      severity: "info",
      repo: name,
    });
  }
  return checks;
}

async function checkAgentConfigs(
  repoPath: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  for (const forbidden of (await import("./types.js")).FORBIDDEN_AGENT_CONFIGS) {
    try {
      await stat(join(repoPath, forbidden));
      checks.push({
        name: `${name}:forbidden-agent-config:${forbidden}`,
        ok: false,
        detail: `${forbidden} is forbidden inside repo (Rule 5)`,
        severity: "error",
        repo: name,
      });
    } catch {
      checks.push({
        name: `${name}:forbidden-agent-config:${forbidden}`,
        ok: true,
        detail: "absent",
        severity: "info",
        repo: name,
      });
    }
  }
  return checks;
}

async function checkTrackedBinaries(
  repoPath: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  try {
    const tracked = git(repoPath, "ls-files").split("\n");
    for (const f of tracked) {
      if ((await import("./types.js")).FORBIDDEN_BINARY_EXTS.has(extname(f).toLowerCase())) {
        checks.push({
          name: `${name}:tracked-binary:${f}`,
          ok: false,
          detail: `${f} is a tracked binary (Rule 7)`,
          severity: "error",
          repo: name,
        });
      }
    }
  } catch {
    // ignore
  }
  return checks;
}

async function checkWorktrees(
  repoPath: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  try {
    const wtLines = git(repoPath, "worktree", "list", "--porcelain")
      .split("\n")
      .filter((l: string) => l.startsWith("worktree "));
    if (wtLines.length > 1) {
      checks.push({
        name: `${name}:stale-worktree`,
        ok: false,
        detail: `${wtLines.length} attached worktrees (Rule 8 requires <= 1)`,
        severity: "error",
        repo: name,
      });
    } else {
      checks.push({
        name: `${name}:worktree`,
        ok: true,
        detail: `${wtLines.length} worktree(s)`,
        severity: "info",
        repo: name,
      });
    }
  } catch {
    // ignore
  }
  return checks;
}

export async function checkCiWorkflows(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);
  const wfDir = join(repoPath, ".github", "workflows");

  try {
    await stat(wfDir);
  } catch {
    checks.push({
      name: `${name}:ci-workflows`,
      ok: false,
      detail: "missing .github/workflows",
      severity: "error",
      repo: name,
    });
    return checks;
  }

  checks.push(...(await checkWorkflowCount(wfDir, name)));
  checks.push(...(await checkPrimaryWorkflow(wfDir, name)));

  return checks;
}

async function checkWorkflowCount(
  wfDir: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const wfFiles = (await readdir(wfDir)).filter(
    (f) => f.endsWith(".yml") || f.endsWith(".yaml")
  );

  checks.push({
    name: `${name}:ci-workflow-count`,
    ok: wfFiles.length <= 3,
    detail: `${wfFiles.length} workflows in .github/workflows (Rule 12 max 3)`,
    severity: wfFiles.length <= 3 ? "info" : "error",
    repo: name,
  });
  return checks;
}

async function checkPrimaryWorkflow(
  wfDir: string,
  name: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const primaryWf = name === "mw-docs" ? "deploy.yml" : "ci.yml";
  const primaryPath = join(wfDir, primaryWf);

  try {
    const primaryText = await readFile(primaryPath, "utf8");
    if (!primaryText.includes("gitleaks")) {
      checks.push({
        name: `${name}:ci-security`,
        ok: false,
        detail: `.github/workflows/${primaryWf} missing gitleaks (Rule 12)`,
        severity: "error",
        repo: name,
      });
    } else {
      checks.push({
        name: `${name}:ci-security`,
        ok: true,
        detail: "gitleaks present",
        severity: "info",
        repo: name,
      });
    }
    if (primaryText.includes(".github/workflow-templates/commitlint.config.js")) {
      checks.push({
        name: `${name}:ci-commitlint`,
        ok: false,
        detail: `references missing .github/workflow-templates/commitlint.config.js`,
        severity: "error",
        repo: name,
      });
    }
  } catch {
    checks.push({
      name: `${name}:ci-primary`,
      ok: false,
      detail: `missing .github/workflows/${primaryWf}`,
      severity: "error",
      repo: name,
    });
  }
  return checks;
}