/**
 * Drift Repo Checks — repo presence, branch, remote, and README consistency.
 */

import { join } from "node:path";
import { stat, readFile } from "node:fs/promises";
import type { VerifierCheck } from "./types.js";
import { git } from "./drift-util.js";

export async function checkRepoBasics(
  repoRoot: string,
  entry: any,
  strict: boolean
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  if (!(await stat(repoPath).then(() => true).catch(() => false))) {
    if (strict) {
      checks.push({
        name: `${name}:missing`,
        ok: false,
        detail: "not cloned",
        severity: "error",
        repo: name,
      });
    }
    return checks;
  }

  checks.push(...(await checkBranch(repoPath, name, entry)));
  checks.push(...(await checkRemote(repoPath, name, entry)));

  return checks;
}

async function checkBranch(
  repoPath: string,
  name: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  try {
    const branch = git(repoPath, "rev-parse", "--abbrev-ref", "HEAD");
    const expectedBranch = entry.defaultBranch;
    const isAllowed = (await import("./types.js")).isBranchAllowed(branch, expectedBranch);
    checks.push({
      name: `${name}:branch`,
      ok: isAllowed,
      detail: isAllowed ? `on ${branch}` : `${branch} != manifest ${expectedBranch}`,
      severity: isAllowed ? "info" : "error",
      repo: name,
    });
  } catch {
    checks.push({
      name: `${name}:branch`,
      ok: false,
      detail: "rev-parse failed",
      severity: "error",
      repo: name,
    });
  }
  return checks;
}

async function checkRemote(
  repoPath: string,
  name: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  try {
    const remote = git(repoPath, "remote", "get-url", "origin");
    const expectedRemote = `https://github.com/${entry.github}.git`;
    const ok = remote.replace(/\/+$/, "") === expectedRemote.replace(/\/+$/, "");
    checks.push({
      name: `${name}:remote`,
      ok,
      detail: ok ? "origin matches" : `${remote} != ${expectedRemote}`,
      severity: ok ? "info" : "error",
      repo: name,
    });
  } catch {
    checks.push({
      name: `${name}:remote`,
      ok: false,
      detail: "no origin",
      severity: "error",
      repo: name,
    });
  }
  return checks;
}

export async function checkReadme(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const readmePath = join(repoRoot, name, "README.md");

  try {
    const readmeText = await readFile(readmePath, "utf8");

    for (const section of (await import("./types.js")).README_SECTIONS) {
      if (!readmeText.includes(`## ${section}`)) {
        checks.push({
          name: `${name}:readme-section:${section}`,
          ok: false,
          detail: `missing '## ${section}'`,
          severity: "warning",
          repo: name,
        });
      } else {
        checks.push({
          name: `${name}:readme-section:${section}`,
          ok: true,
          detail: "present",
          severity: "info",
          repo: name,
        });
      }
    }

    if (name in (await import("./types.js")).MANIFEST_COMMANDS) {
      const manifestCmds = (await import("./types.js")).MANIFEST_COMMANDS[name];
      for (const cmd of manifestCmds) {
        const key = cmd.split(" ")[0];
        if (key && !readmeText.includes(key)) {
          checks.push({
            name: `${name}:readme-command`,
            ok: false,
            detail: `README missing manifest command: ${cmd}`,
            severity: "warning",
            repo: name,
          });
        }
      }
    }
  } catch {
    checks.push({
      name: `${name}:readme`,
      ok: false,
      detail: "README.md absent",
      severity: "error",
      repo: name,
    });
  }

  return checks;
}