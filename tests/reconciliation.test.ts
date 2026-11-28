import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { reconcilePlan } from "../src/reconciliation/index.js";

const repoRoot = resolve(process.cwd(), "..");

describe("reconciliation reader", () => {
  it("loads the canonical v4 historical bundle without mutation", async () => {
    const report = await reconcilePlan(repoRoot, "empire-convergence-v4", { targets: ["local"] });
    expect(report.schema_version).toBe("1.0.0");
    expect(report.plan_id).toBe("empire-convergence-v4");
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.plane).toBe("git_spec");
    expect(report.clean).toBe(true);
  });

  it("reports missing task projections deterministically", async () => {
    const report = await reconcilePlan(repoRoot, "empire-convergence-v4", { targets: ["taskos"] });
    expect(report.summary.in_sync).toBeGreaterThan(0);
    expect(report.clean).toBe(true);
    expect(report.findings.every((finding) => finding.safe_action === "none")).toBe(true);
  });

  it("returns an unreadable finding for an unknown plan", async () => {
    const report = await reconcilePlan(repoRoot, "does-not-exist", { targets: ["local"] });
    expect(report.summary.unreadable).toBe(1);
    expect(report.findings[0]?.needs_triage).toBe(true);
    expect(report.clean).toBe(false);
  });
});
