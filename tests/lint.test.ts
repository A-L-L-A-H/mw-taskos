import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { resolve } from "node:path";

describe("lint", () => {
  const repoRoot = resolve(import.meta.dirname, "..");

  it("runs eslint without errors on core source files", () => {
    const result = execSync("bun run lint", {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: "pipe",
    });
    // eslint outputs nothing on success, so we check exit code (0 = success)
    expect(result).toBe("");
  });
});