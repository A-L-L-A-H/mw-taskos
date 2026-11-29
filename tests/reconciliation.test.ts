import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { reconcilePlan } from "../src/reconciliation/index.js";

const workspaceRoot = resolve(process.cwd(), "..");
const canonicalPlanId = "sovereign-empire-v5";
let repoRoot: string;

beforeAll(async () => {
  repoRoot = await mkdtemp(join(tmpdir(), "plan-taskos-reconcile-"));
  const planDir = join(repoRoot, ".plan", canonicalPlanId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  const task = {
    urn: `urn:mw:work:local/repo:${canonicalPlanId}:W0/R01`,
    code: "R01",
    kind: "task",
    title: "Reconcile sample task",
    lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ["src/a.ts"], owner_globs: [], invariants: [], do_not: [] },
    graph: { depends_on: [] },
    knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
    verification: {
      commands: [{ cmd: "node -e \"process.exit(0)\"", expected_exit_code: 0 }],
      acceptance_criteria: ["exits zero"],
    },
    projections: { taskos_code: "R01" },
  };
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: canonicalPlanId,
      title: "Reconciliation fixture",
      repo: { org: "local", name: "repo", target_branch: "main" },
      adr_file: `.plan/${canonicalPlanId}/ADR-001-${canonicalPlanId}.md`,
      execution_policy: {
        max_attempts_per_task: 1,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: canonicalPlanId, orm_project_code: canonicalPlanId },
      waves: [{ id: "W0", title: "Wave 0", wave_file: `.plan/${canonicalPlanId}/waves/W0.json`, depends_on: [] }],
      documents: [],
    }),
    "utf8"
  );
  await writeFile(
    join(planDir, "waves", "W0.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: canonicalPlanId,
      wave_id: "W0",
      title: "Wave 0",
      tasks: [task],
    }),
    "utf8"
  );
  await writeFile(join(planDir, "specs", "W0.md"), "# Wave 0 Spec\n\n## R01\n\n- Verify: exits zero\n", "utf8");
  await writeFile(join(planDir, `ADR-001-${canonicalPlanId}.md`), "# ADR-001\n\n## Status\n\naccepted\n", "utf8");
});

afterAll(async () => {
  if (repoRoot) await rm(repoRoot, { recursive: true, force: true });
});

describe("reconciliation reader", () => {
  it("loads the canonical v5 bundle without mutation", async () => {
    const report = await reconcilePlan(repoRoot, canonicalPlanId, { targets: ["local"] });
    expect(report.schema_version).toBe("1.0.0");
    expect(report.plan_id).toBe(canonicalPlanId);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.plane).toBe("git_spec");
    expect(report.findings[0]?.status).toBe("in_sync");
    expect(report.clean).toBe(true);
  });

  it("reports canonical task projections deterministically", async () => {
    const report = await reconcilePlan(repoRoot, canonicalPlanId, { targets: ["taskos"] });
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
