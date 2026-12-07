/**
 * Regression: per-command --help / -h must print usage text and must not execute the command.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const CLI_PATH = join(__dirname, "..", "dist", "cli.js");

function runCli(args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: join(__dirname, ".."),
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

describe("CLI per-command help routing", () => {
  it("doctor --help prints usage and does not run health checks", () => {
    const run = runCli(["doctor", "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("plan-taskos doctor");
    expect(run.stdout).toContain("Usage: plan-taskos doctor");
    expect(run.stdout).not.toContain("Cek Kesehatan Kelas");
  });

  it("doctor -h also prints usage without side effects", () => {
    const run = runCli(["doctor", "-h"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Usage: plan-taskos doctor");
    expect(run.stdout).not.toContain("Cek Kesehatan Kelas");
  });

  it("serve --help does not start the server", () => {
    const run = runCli(["serve", "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("plan-taskos serve");
    expect(run.stdout).toContain("--insecure-host");
    expect(run.stdout).not.toContain("observatory listening");
  });

  it("mcp --help does not start the MCP server", () => {
    const run = runCli(["mcp", "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("plan-taskos mcp");
    expect(run.stdout).toContain("--allow-write");
  });

  it("lint --help prints usage and does not execute lint", () => {
    const run = runCli(["lint", "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("plan-taskos lint");
    expect(run.stdout).toContain("Usage: plan-taskos lint");
  });

  it("unknown command with --help reports no help available but exits 0", () => {
    const run = runCli(["totally-unknown", "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("No help available");
  });
});
