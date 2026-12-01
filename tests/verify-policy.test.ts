import { describe, it, expect } from "vitest";
import { checkVerifyCommand, validateTaskVerifyCommands } from "../src/core/verify-policy.js";
import { validatePlanBundle } from "../src/core/validator.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../src/core/types.js";
import {
  buildWorkGraphDag,
  selectDisjointFrontier,
  dagFingerprint,
} from "../src/core/dag.js";
import { reconcileTaskPlanes, FIELD_AUTHORITY_MAP, mapWorkStatusToOrm } from "../src/core/authority.js";

// --- verify-policy.test.ts ---
function makeTask(cmd: string, overrides?: Partial<PlanTaskIR>): PlanTaskIR {
  return {
    urn: "urn:mw:work:moonwitness/test/v30plan:W1/T01",
    code: "T01",
    kind: "task",
    title: "V30 verify policy test task",
    lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ["src/core/validator.ts"] },
    graph: { depends_on: [] },
    knowledge: {},
    verification: {
      commands: [{ cmd }],
      acceptance_criteria: ["All checks pass"],
    },
    projections: {},
    ...overrides,
  };
}

function makeBundle(tasks: PlanTaskIR[]): LoadedPlanBundle {
  return {
    format: "plan-taskos/v1",
    source_path: ".plan/v30plan",
    manifest: {
      schema_version: "1.0.0",
      plan_id: "v30plan",
      title: "V30 Policy Plan",
      repo: { org: "moonwitness", name: "test", target_branch: "main" },
      adr_file: "ADR-000.md",
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "flash",
        escalation_chain: ["flash", "neon"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: {
        github_fold_mode: "task",
        taskos_project: "test",
        orm_project_code: "TEST",
      },
      waves: [
        {
          id: "W1",
          title: "Wave 1",
          wave_file: ".plan/v30plan/waves/W1.json",
          depends_on: [],
        },
      ],
      documents: [],
    },
    waves: [
      {
        schema_version: "1.0.0",
        plan_id: "v30plan",
        wave_id: "W1",
        title: "Wave 1",
        tasks,
      },
    ],
    documents: [],
  };
}

describe("V30: realistic verify command policy", () => {
  describe("checkVerifyCommand rejects dummy/no-op placeholders", () => {
    const dummyCases: Array<[string, string]> = [
      ["bun --version", "version-or-help-only"],
      ["node --version", "version-or-help-only"],
      ["node -v", "version-or-help-only"],
      ["npm --version", "version-or-help-only"],
      ["git --version", "version-or-help-only"],
      ["go version", "version-or-help-only"],
      ["python3 --help", "version-or-help-only"],
      ["true", "shell-noop"],
      ["/bin/true", "shell-noop"],
      ["/usr/bin/true", "shell-noop"],
      [":", "shell-noop"],
      ["exit 0", "shell-noop"],
      ["exit", "shell-noop"],
      ["noop", "shell-noop"],
      ["sleep 1", "shell-noop"],
      ["echo ok", "print-only"],
      ["echo 'all good'", "print-only"],
      ["printf 'done\\n'", "print-only"],
      ["Write-Output 'ok'", "print-only"],
      ["pwd", "env-info-only"],
      ["whoami", "env-info-only"],
      ["uname -a", "env-info-only"],
      ["TODO", "placeholder-literal"],
      ["TBD", "placeholder-literal"],
      ["N/A", "placeholder-literal"],
      ["FOO=bar true", "shell-noop"],
      ["(true)", "shell-noop"],
      ["echo ok && true", "print-only"],
      ["node --version; exit 0", "version-or-help-only"],
      ["echo ok | cat", "print-only"],
      ["echo ok | true", "print-only"],
    ];

    for (const [cmd, expectedRule] of dummyCases) {
      it(`rejects "${cmd}" (${expectedRule})`, () => {
        const violation = checkVerifyCommand(cmd);
        expect(violation).not.toBeNull();
        expect(violation!.code).toBe("DUMMY_VERIFY_COMMAND");
        expect(violation!.matchedRule).toBe(expectedRule);
      });
    }

    it("rejects empty or whitespace-only commands with EMPTY_VERIFY_COMMAND", () => {
      for (const cmd of ["", "   ", "\t\n"]) {
        const violation = checkVerifyCommand(cmd);
        expect(violation).not.toBeNull();
        expect(violation!.code).toBe("EMPTY_VERIFY_COMMAND");
      }
    });
  });

  describe("checkVerifyCommand accepts realistic verify commands", () => {
    const validCommands = [
      "npm test",
      "npm run build && npm test",
      "bun test",
      "npx vitest run tests/verify-policy.test.ts",
      "tsc --noEmit",
      "node --test",
      "node scripts/verify.mjs",
      "pytest -q",
      "cargo test --workspace",
      "go test ./...",
      "git diff --check",
      "npm test && echo 'all passed'",
      "echo '{\"ok\":true}' | node -e 'process.exit(0)'",
    ];

    for (const cmd of validCommands) {
      it(`accepts "${cmd}"`, () => {
        expect(checkVerifyCommand(cmd)).toBeNull();
      });
    }
  });

  describe("non-executable overrides", () => {
    it("allows dummy command when allowNonExecutable option is true", () => {
      expect(checkVerifyCommand("echo manual-check", { allowNonExecutable: true })).toBeNull();
    });

    it("allows dummy command with inline # allow-non-executable comment", () => {
      expect(checkVerifyCommand("echo manual-check # allow-non-executable")).toBeNull();
    });

    it("allows dummy command when acceptance_criteria contains [non-executable]", () => {
      const task = makeTask("echo docs-reviewed", {
        verification: {
          commands: [{ cmd: "echo docs-reviewed" }],
          acceptance_criteria: ["[non-executable] Manual architecture review completed"],
        },
      });
      expect(validateTaskVerifyCommands(task)).toEqual([]);
    });

    it("allows dummy command for specific task codes via allowNonExecutableTasks", () => {
      const task = makeTask("true", { code: "T09" });
      expect(validateTaskVerifyCommands(task, { allowNonExecutableTasks: ["T09"] })).toEqual([]);
      expect(validateTaskVerifyCommands(task, { allowNonExecutableTasks: ["T01"] }).length).toBe(1);
    });
  });

  describe("validatePlanBundle integration", () => {
    it("fails validation with DUMMY_VERIFY_COMMAND when a task uses a placeholder command", async () => {
      const bundle = makeBundle([makeTask("bun --version")]);
      const result = await validatePlanBundle(bundle);
      expect(result.valid).toBe(false);
      const v30Errors = result.errors.filter((e) => e.code === "DUMMY_VERIFY_COMMAND");
      expect(v30Errors).toHaveLength(1);
      expect(v30Errors[0].taskCode).toBe("T01");
      expect(v30Errors[0].waveId).toBe("W1");
      expect(v30Errors[0].message).toContain("V30");
      expect(v30Errors[0].message).toContain("bun --version");
    });

    it("passes validation when verifyPolicy.allowNonExecutable is set", async () => {
      const bundle = makeBundle([makeTask("true")]);
      const result = await validatePlanBundle(bundle, {
        verifyPolicy: { allowNonExecutable: true },
      });
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it("passes validation when all tasks have realistic verify commands", async () => {
      const bundle = makeBundle([makeTask("npm run build && npm test")]);
      const result = await validatePlanBundle(bundle);
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
    });
  });
});

// --- dag-authority.test.ts ---
function task(
  code: string,
  dependsOn: string[] = [],
  status: "backlog" | "todo" | "in_progress" | "review" | "done" | "blocked" | "skipped" | "cancelled" = "todo",
  ownerFiles: string[] = []
): PlanTaskIR {
  return {
    urn: `urn:mw:work:moonwitness/test/plan:W1/${code}`,
    code,
    kind: "task",
    title: `task ${code}`,
    lifecycle: { status, delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ownerFiles },
    graph: { depends_on: dependsOn },
    knowledge: {},
    verification: { commands: [{ cmd: "echo" }], acceptance_criteria: ["c1"] },
    projections: {},
  } as unknown as PlanTaskIR;
}

describe("dag + authority (Wave 1)", () => {
  it("detects cycles without infinite recursion", () => {
    const tasks = [task("T01", ["T02"]), task("T02", ["T03"]), task("T03", ["T01"])];
    const dag = buildWorkGraphDag(tasks);
    expect(dag.cycles.length).toBeGreaterThan(0);
  });

  it("computes topological depth and ready/blocked states", () => {
    const tasks = [
      task("T01", [], "done"),
      task("T02", ["T01"], "todo"),
      task("T03", ["T02"], "todo"),
    ];
    const dag = buildWorkGraphDag(tasks);
    const byCode = new Map(dag.nodes.map((n) => [n.code, n]));
    expect(byCode.get("T02")!.depth).toBeGreaterThan(byCode.get("T01")!.depth);
    expect(byCode.get("T02")!.state).toBe("ready");
  });

  it("selects disjoint parallel frontier prioritizing critical path", () => {
    const tasks = [
      task("T01", [], "todo", ["apps/api/src/a.ts"]),
      task("T02", [], "todo", ["apps/api/src/b.ts"]),
      task("T03", [], "todo", ["apps/api/src/shared.ts"]),
    ];
    const dag = buildWorkGraphDag(tasks);
    const frontier = selectDisjointFrontier(dag, 2);
    expect(frontier.length).toBeLessThanOrEqual(2);
    const codes = frontier.map((n) => n.code);
    // T03 overlaps T01/T02 via shared.ts only if shared; here a.ts/b.ts/shared.ts are disjoint
    expect(codes.sort()).toEqual(["T01", "T02"].sort());
  });

  it("authority.ts rejects github_human overwriting lifecycle.status (owned by proof_runner)", () => {
    const current = task("T01", [], "todo", ["a.ts"]);
    const incoming = {
      lifecycle: { status: "done" },
      projections: { github_issue_number: 42 },
    } as unknown as PlanTaskIR;
    const result = reconcileTaskPlanes(current, incoming, "github_human");
    expect(result.needsTriage).toBe(true);
    expect(result.rejectedFields).toContain("lifecycle.status");
  });

  it("authority.ts allows proof_runner to set lifecycle.status", () => {
    const current = task("T01", [], "todo", ["a.ts"]);
    const incoming = { lifecycle: { status: "done" } } as unknown as PlanTaskIR;
    const result = reconcileTaskPlanes(current, incoming, "proof_runner");
    expect(result.needsTriage).toBe(false);
    expect(result.rejectedFields).toBeUndefined();
    expect((result.merged.lifecycle as unknown as { status: string }).status).toBe("done");
  });

  it("authority.ts zero-loop idempotency", () => {
    const current = task("T01", [], "todo", ["a.ts"]);
    const incoming = { projections: { github_issue_number: 7 } } as unknown as PlanTaskIR;
    const first = reconcileTaskPlanes(current, incoming, "github_human");
    const second = reconcileTaskPlanes(first.merged, first.merged as unknown as PlanTaskIR, "github_human");
    expect(second.noop).toBe(true);
    expect(first.planeHash).toBe(second.planeHash);
  });

  it("FIELD_AUTHORITY_MAP covers all six planes", () => {
    const planes = new Set(FIELD_AUTHORITY_MAP.map((e) => e.plane));
    expect(planes.size).toBe(6);
  });

  it("mapWorkStatusToOrm bijective mapping", () => {
    expect(mapWorkStatusToOrm("in_progress")).toBe("in_progress");
    expect(mapWorkStatusToOrm("review")).toBe("code_review");
    expect(mapWorkStatusToOrm("done")).toBe("done");
  });

  it("dagFingerprint is stable", () => {
    const tasks = [task("T01", []), task("T02", ["T01"])];
    const dag = buildWorkGraphDag(tasks);
    expect(dagFingerprint(dag)).toBe(dagFingerprint(dag));
  });
});
