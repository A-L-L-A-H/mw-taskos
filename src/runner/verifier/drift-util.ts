/**
 * Drift Utilities — shared git and JSON helpers for drift checks.
 */

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

export function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr?.toString() || "git command failed");
  }
  return result.stdout.trim();
}

export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}