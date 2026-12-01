/**
 * Drift Lockfile & Env Checks — lockfile policy and tracked env detection.
 */

import { join } from "node:path";
import { stat } from "node:fs/promises";
import type { VerifierCheck } from "./types.js";
import { git } from "./drift-util.js";

export async function checkLockfiles(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  const hasCargo = await exists(join(repoPath, "Cargo.toml"));
  const hasGoMod = await exists(join(repoPath, "go.mod"));
  const hasPackage = await exists(join(repoPath, "package.json"));
  const isGoOrRust = hasGoMod || hasCargo;

  if (hasCargo) {
    checks.push(...(await checkLockPresent(repoPath, name, "Cargo.lock", "cargo")));
  }

  if (hasPackage && !isGoOrRust) {
    const hasBun = await exists(join(repoPath, "bun.lock"));
    const hasNpm = await exists(join(repoPath, "package-lock.json"));
    checks.push({
      name: `${name}:lockfile:npm`,
      ok: hasBun || hasNpm,
      detail: hasBun || hasNpm
        ? hasBun
          ? "bun.lock"
          : "package-lock.json"
        : "missing bun.lock or package-lock.json",
      severity: hasBun || hasNpm ? "info" : "error",
      repo: name,
    });
  }

  return checks;
}

async function checkLockPresent(
  repoPath: string,
  name: string,
  lockFile: string,
  kind: string
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const present = await exists(join(repoPath, lockFile));
  checks.push({
    name: `${name}:lockfile:${kind}`,
    ok: present,
    detail: present ? `${lockFile} present` : `missing ${lockFile}`,
    severity: present ? "info" : "error",
    repo: name,
  });
  return checks;
}

export async function checkTrackedEnvFiles(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  try {
    const tracked = git(repoPath, "ls-files", ".env", ".env.production", ".env.local")
      .split("\n")
      .filter(Boolean);
    for (const f of tracked) {
      checks.push({
        name: `${name}:tracked-env:${f}`,
        ok: false,
        detail: `${f} is committed; must not be committed`,
        severity: "error",
        repo: name,
      });
    }
  } catch {
    // ignore
  }

  return checks;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true).catch(() => false);
}