/**
 * ADR-007 regression: policy-bounded conflict resolution.
 *
 * Covers policy loading (default, plan file, invalid file), strategy
 * classification per conflict class, escalation-only guarantees, dry-run vs
 * apply, proof hash pairs, maxBatch, and the I4 dirty-tree guard.
 */
import { describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  DEFAULT_RESOLUTION_POLICY,
  ResolutionPolicyError,
  isGitWorkingTreeClean,
  loadResolutionPolicy,
  parseResolutionPolicy,
  resolutionPolicyPaths,
  resolveFindings,
} from "../src/reconciliation/resolver.js";
import type { ReconciliationFinding } from "../src/reconciliation/index.js";

function finding(overrides: Partial<ReconciliationFinding>): ReconciliationFinding {
  return {
    status: "changed",
    plane: "markdown",
    plan_id: "p1",
    authority: "git_spec",
    needs_triage: false,
    safe_action: "refresh",
    message: "test finding",
    ...overrides,
  } as ReconciliationFinding;
}

async function tempDir(): Promise<string> {
  return mkdtemp(join(process.env.TEMP ?? tmpdir(), "resolver-test-"));
}

describe("ResolutionPolicy loader", () => {
  it("returns the default policy when no file exists", async () => {
    const dir = await tempDir();
    try {
      const policy = await loadResolutionPolicy(dir, "no-such-plan");
      expect(policy).toEqual(DEFAULT_RESOLUTION_POLICY);
      expect(policy.defaults.dryRun).toBe(true);
      expect(policy.defaults.maxBatch).toBe(5);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("loads a plan-scoped policy file before repo-root and home", async () => {
    const dir = await tempDir();
    try {
      await mkdir(join(dir, ".plan", "p1"), { recursive: true });
      await writeFile(
        join(dir, ".plan", "p1", "resolution-policy.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          strategies: { ormChanged: { enabled: true, requireCleanTree: false } },
          defaults: { dryRun: false, maxBatch: 2 },
        })
      );
      const policy = await loadResolutionPolicy(dir, "p1");
      expect(policy.strategies.ormChanged.enabled).toBe(true);
      expect(policy.strategies.ormChanged.requireCleanTree).toBe(false);
      expect(policy.defaults.maxBatch).toBe(2);
      expect(resolutionPolicyPaths(dir, "p1")[0]).toContain(join(".plan", "p1"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects a wrong schema_version", () => {
    expect(() => parseResolutionPolicy({ schema_version: "2.0.0" })).toThrow(ResolutionPolicyError);
  });

  it("rejects a non-boolean strategy toggle", () => {
    expect(() =>
      parseResolutionPolicy({ schema_version: "1.0.0", strategies: { ormChanged: { enabled: "yes" } } })
    ).toThrow(ResolutionPolicyError);
  });

  it("rejects a non-positive maxBatch", () => {
    expect(() =>
      parseResolutionPolicy({ schema_version: "1.0.0", defaults: { maxBatch: 0 } })
    ).toThrow(ResolutionPolicyError);
  });

  it("cannot enable escalation-only strategies from a policy file", () => {
    const policy = parseResolutionPolicy({
      schema_version: "1.0.0",
      strategies: {
        ormTombstone: { enabled: true },
        ormAdded: { enabled: true },
        unauthorizedPlane: { enabled: true },
      },
    });
    expect(policy.strategies.ormTombstone.enabled).toBe(false);
    expect(policy.strategies.ormAdded.enabled).toBe(false);
    expect(policy.strategies.unauthorizedPlane.enabled).toBe(false);
  });

  it("throws when a file exists but is invalid JSON", async () => {
    const dir = await tempDir();
    try {
      await writeFile(join(dir, "resolution-policy.json"), "{ not json");
      await expect(loadResolutionPolicy(dir)).rejects.toThrow(ResolutionPolicyError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveFindings strategy classification", () => {
  it("dry-run skips every repair and keeps hash pairs equal", async () => {
    const report = await resolveFindings("p1", [finding({})], DEFAULT_RESOLUTION_POLICY);
    expect(report.dry_run).toBe(true);
    expect(report.proofs).toHaveLength(1);
    expect(report.proofs[0]!.status).toBe("skipped");
    expect(report.proofs[0]!.before_hash).toBe(report.proofs[0]!.after_hash);
    expect(report.proofs[0]!.strategy).toBe("gitSpecToProjection:markdown");
  });

  it("escalates tombstones, unknown projections and cross-plane violations", async () => {
    const report = await resolveFindings(
      "p1",
      [
        finding({ status: "conflict", plane: "orm" }),
        finding({ status: "added", plane: "orm" }),
        finding({ status: "unauthorized", plane: "github" }),
      ],
      DEFAULT_RESOLUTION_POLICY
    );
    expect(report.proofs.map((p) => p.strategy)).toEqual([
      "ormTombstone",
      "ormAdded",
      "unauthorizedPlane",
    ]);
    expect(report.proofs.every((p) => p.status === "escalated")).toBe(true);
    expect(report.summary.escalated).toBe(3);
    expect(report.clean).toBe(false);
  });

  it("in_sync findings are skipped with strategy none", async () => {
    const report = await resolveFindings("p1", [finding({ status: "in_sync" })], DEFAULT_RESOLUTION_POLICY);
    expect(report.proofs[0]!.strategy).toBe("none");
    expect(report.proofs[0]!.status).toBe("skipped");
  });

  it("apply runs the handler and records a new after_hash", async () => {
    let calls = 0;
    const report = await resolveFindings("p1", [finding({})], DEFAULT_RESOLUTION_POLICY, {
      dryRun: false,
      apply: async (proof) => {
        calls += 1;
        return { ...proof, status: "applied", after_hash: "after", message: "applied" };
      },
    });
    expect(calls).toBe(1);
    expect(report.summary.applied).toBe(1);
    expect(report.clean).toBe(true);
    expect(report.proofs[0]!.before_hash).not.toBe(report.proofs[0]!.after_hash);
  });

  it("apply without a handler is skipped, never applied", async () => {
    const report = await resolveFindings("p1", [finding({})], DEFAULT_RESOLUTION_POLICY, { dryRun: false });
    expect(report.summary.applied).toBe(0);
    expect(report.summary.skipped).toBe(1);
  });

  it("honours maxBatch and skips the remainder", async () => {
    const findings = Array.from({ length: 7 }, () => finding({}));
    let calls = 0;
    const report = await resolveFindings("p1", findings, DEFAULT_RESOLUTION_POLICY, {
      dryRun: false,
      apply: async (proof) => {
        calls += 1;
        return { ...proof, status: "applied" };
      },
    });
    expect(calls).toBe(5);
    expect(report.summary.applied).toBe(5);
    expect(report.summary.skipped).toBe(2);
  });

  it("records a handler error as escalated and keeps the run alive", async () => {
    const report = await resolveFindings("p1", [finding({})], DEFAULT_RESOLUTION_POLICY, {
      dryRun: false,
      apply: async () => {
        throw new Error("boom");
      },
    });
    expect(report.summary.errors).toBe(1);
    expect(report.proofs[0]!.status).toBe("escalated");
    expect(report.proofs[0]!.message).toContain("boom");
    expect(report.clean).toBe(false);
  });

  it("only classifies enabled projection planes", async () => {
    const policy = parseResolutionPolicy({
      schema_version: "1.0.0",
      strategies: { gitSpecToProjection: { enabled: true, planes: ["markdown"] } },
    });
    const report = await resolveFindings(
      "p1",
      [finding({ plane: "markdown" }), finding({ plane: "taskos_v2" })],
      policy
    );
    expect(report.proofs[0]!.strategy).toBe("gitSpecToProjection:markdown");
    expect(report.proofs[1]!.strategy).toBe("none");
    expect(report.proofs[1]!.status).toBe("skipped");
  });
});

describe("isGitWorkingTreeClean (I4 guard)", () => {
  it("returns false for a directory that is not a git repo", () => {
    expect(isGitWorkingTreeClean(join(process.cwd(), "definitely-not-a-repo-xyz"))).toBe(false);
  });
});
