import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runMagpieAuditDiff } from "../src/swarm/magpie-audit.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

const isWindows = process.platform === "win32";

describe("Magpie Hostile Diff Auditor", () => {
  it("audits explicit context_files even when tracked git diff is empty and rejects traversal", async () => {
    const repo = makeTempDir("mw-audit-");
    writeFileSync(join(repo, "service.ts"), "export const durable = true;\n", "utf8");

    await expect(
      runMagpieAuditDiff({
        cwd: repo,
        context_files: ["../outside-secret.txt"],
        gitDiffRunner: async () => "",
      }),
    ).rejects.toThrow(/SECURITY_VIOLATION/);

    let sentPrompt = "";
    const verdict = await runMagpieAuditDiff({
      cwd: repo,
      context_files: ["service.ts"],
      focus: "cold restart persistence",
      gitDiffRunner: async () => "",
      callRouter: async <T = unknown>(_p: string, opts?: { body?: string }): Promise<T> => {
        sentPrompt = opts?.body ?? "";
        return { choices: [{ message: { content: "[UNBROKEN] Verified service.ts" } }] } as T;
      },
    });

    expect(sentPrompt).toContain("CONTEXT FILE service.ts");
    expect(verdict).toContain("[UNBROKEN]");

    const emptyVerdict = await runMagpieAuditDiff({
      cwd: repo,
      gitDiffRunner: async () => "",
    });
    expect(emptyVerdict).toContain("[UNBROKEN]");
  });

  it("rejects symlinks in context_files", async () => {
    const repo = makeTempDir("mw-audit-symlink-");
    const targetFile = join(repo, "target.txt");
    writeFileSync(targetFile, "secret content", "utf8");

    const linkFile = join(repo, "link.txt");
    if (isWindows) {
      const targetDir = join(repo, "target-dir");
      mkdirSync(targetDir);
      symlinkSync(targetDir, linkFile, "junction");
    } else {
      symlinkSync(targetFile, linkFile);
    }

    await expect(
      runMagpieAuditDiff({
        cwd: repo,
        context_files: ["link.txt"],
        gitDiffRunner: async () => "",
      }),
    ).rejects.toThrow(/SECURITY_VIOLATION: symlinks are forbidden/);
  });

  it("rejects symlinks pointing outside cwd", async () => {
    const repo = makeTempDir("mw-audit-symlink-out-");
    const outsideDir = makeTempDir("mw-audit-outside-");
    const outsideFile = join(outsideDir, "secret.txt");
    writeFileSync(outsideFile, "outside secret", "utf8");

    const linkFile = join(repo, "link.txt");
    if (isWindows) {
      symlinkSync(outsideDir, linkFile, "junction");
    } else {
      symlinkSync(outsideFile, linkFile);
    }

    await expect(
      runMagpieAuditDiff({
        cwd: repo,
        context_files: ["link.txt"],
        gitDiffRunner: async () => "",
      }),
    ).rejects.toThrow(/SECURITY_VIOLATION: symlinks are forbidden/);
  });

  it("rejects absolute paths outside cwd", async () => {
    const repo = makeTempDir("mw-audit-abs-");
    const outsideDir = makeTempDir("mw-audit-outside2-");
    const outsideFile = join(outsideDir, "secret.txt");
    writeFileSync(outsideFile, "outside secret", "utf8");

    await expect(
      runMagpieAuditDiff({
        cwd: repo,
        context_files: [outsideFile],
        gitDiffRunner: async () => "",
      }),
    ).rejects.toThrow(/SECURITY_VIOLATION: path outside cwd is forbidden/);
  });

  it("rejects nonexistent files", async () => {
    const repo = makeTempDir("mw-audit-nonexist-");

    await expect(
      runMagpieAuditDiff({
        cwd: repo,
        context_files: ["nonexistent.txt"],
        gitDiffRunner: async () => "",
      }),
    ).rejects.toThrow(/SECURITY_VIOLATION: path does not exist/);
  });
});
