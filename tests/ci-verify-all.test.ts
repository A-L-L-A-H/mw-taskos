import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const ciYmlPath = resolve(repoRoot, ".github/workflows/ci.yml");
const ciYml = readFileSync(ciYmlPath, "utf8");

/** Extract the `verify:` job block from ci.yml (2-space YAML job indentation). */
function verifyJob(): string {
  const normalized = ciYml.replace(/\r\n/g, "\n");
  const start = normalized.indexOf("\n  verify:\n");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = normalized.slice(start + 1);
  const nextJob = rest.search(/\n {2}[a-zA-Z0-9_-]+:\n/);
  return nextJob === -1 ? rest : rest.slice(0, nextJob);
}

describe("CI verify job unification", () => {
  it("preserves the exact job name with matrix os interpolation", () => {
    expect(ciYml).toContain("name: verify (${{ matrix.os }})");
  });

  it("preserves the exact matrix with both ubuntu-24.04 and windows-latest", () => {
    expect(ciYml).toContain("os: [ubuntu-24.04, windows-latest]");
  });

  it("contains the single bun run verify:all step", () => {
    expect(ciYml).toContain("bun run verify:all");
    const job = verifyJob();
    expect(job).toContain("bun run verify:all");
    expect(job.match(/bun run verify:all/g)).toHaveLength(1);
  });

  it("preserves the Observability endpoints step", () => {
    expect(verifyJob()).toContain("- name: Observability endpoints");
  });

  it("removes the 8 legacy per-step name labels", () => {
    const legacySteps = [
      "Typecheck",
      "Lint",
      "Format check",
      "Build",
      "Test",
      "Check pinned actions",
      "Check release state",
      "Check documentation contracts",
    ];

    const job = verifyJob();
    for (const step of legacySteps) {
      expect(job).not.toContain(`- name: ${step}`);
    }
  });

  it("keeps checkout, setup-node, setup-bun, and install steps intact", () => {
    const job = verifyJob();
    expect(job).toContain("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1");
    expect(job).toContain("actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1");
    expect(job).toContain("oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6");
    expect(job).toContain("bun install --frozen-lockfile");
  });

  it("runs verify:all and Observability endpoints after dependency installation", () => {
    const job = verifyJob();
    const installIndex = job.indexOf("bun install --frozen-lockfile");
    const verifyIndex = job.indexOf("bun run verify:all");
    const observabilityIndex = job.indexOf("- name: Observability endpoints");

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(verifyIndex).toBeGreaterThan(installIndex);
    expect(observabilityIndex).toBeGreaterThan(verifyIndex);
  });
});
