/**
 * Drift Folder Checks — folder contracts (Rule 6) and hygiene files.
 */

import { join, relative } from "node:path";
import { readdir, stat } from "node:fs/promises";
import type { VerifierCheck } from "./types.js";

export async function checkFolderContracts(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  if (name === "mw-docs") return checks;

  try {
    const walkDir = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const sub of entries) {
        if ((await import("./types.js")).IGNORED_DIRS.has(sub.name)) continue;
        const fullPath = join(dir, sub.name);
        if (sub.isDirectory()) {
          if ((await import("./types.js")).FORBIDDEN_DOCS_DIRS.has(sub.name)) {
            const rel = relative(repoPath, fullPath);
            checks.push({
              name: `${name}:folder-docs`,
              ok: false,
              detail: `repo-level ${rel}/ not allowed (Rule 6); move to mw-docs`,
              severity: "error",
              repo: name,
            });
          }
          await walkDir(fullPath);
        }
      }
    };
    await walkDir(repoPath);
  } catch {
    // ignore
  }

  return checks;
}

export async function checkHygiene(
  repoRoot: string,
  entry: any
): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const name = entry.name;
  const repoPath = join(repoRoot, name);

  for (const f of [
    "LICENSE",
    "CONTRIBUTING.md",
    "SECURITY.md",
    ".env.example",
    ".gitignore",
  ]) {
    try {
      await stat(join(repoPath, f));
    } catch {
      checks.push({
        name: `${name}:hygiene:${f}`,
        ok: false,
        detail: `missing ${f}`,
        severity: "warning",
        repo: name,
      });
    }
  }

  return checks;
}