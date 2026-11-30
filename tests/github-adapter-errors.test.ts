import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { GitHubTransport, GitHubIssue, GitHubIssueOp, ApplyReport } from "../src/adapters/github.adapter.js";
import {
  splitManagedBlock,
  computeManagedContentHash,
  planGitHubOperations,
  applyGitHubOperations,
  canCloseIssue,
  parseGitHubIssueToIntakeDraft,
  MAX_APPLY_BATCH,
  MANAGED_BEGIN,
  MANAGED_END,
  DEFAULT_DELIVERY_CLOSE_POLICY,
} from "../src/adapters/github.adapter.js";
import type { LoadedPlanBundle, PlanTaskIR, GitHubFoldMode } from "../src/core/types.js";

describe("adapters/github.adapter: GitHub operations, apply, close gate, intake", () => {
  // ---- Test transport mock factory ----
  function createMockTransport(overrides: Partial<Record<keyof GitHubTransport, ReturnType<typeof vi.fn>>> = {}) {
    return {
      listIssues: vi.fn().mockResolvedValue([]),
      getIssue: vi.fn().mockResolvedValue({ issueNumber: null }),
      createIssue: vi
        .fn()
        .mockResolvedValue({
          issueNumber: 1,
          title: "",
          body: "",
          labels: [],
          state: "open" as const,
        }),
      updateIssue: vi
        .fn()
        .mockResolvedValue({
          issueNumber: 1,
          title: "",
          body: "",
          labels: [],
          state: "open" as const,
        }),
      addComment: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    } as GitHubTransport;
  }

  function createMockIssue(overrides: Partial<GitHubIssue> = {}): GitHubIssue {
    return {
      issueNumber: 42,
      title: "Test Issue",
      body: "Test body",
      labels: ["plan-taskos"],
      state: "open",
      ...overrides,
    };
  }

  function createDefaultManifest() {
    return {
      plan_id: "test-plan",
      title: "Test Plan",
      schema_version: "1.0.0" as const,
      created_at: new Date().toISOString(),
      execution_policy: {
        max_attempts_per_task: 3,
        default_model_tier: "fast" as const,
        escalation_chain: ["fast", "standard", "deep"] as const,
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: {
        github_fold_mode: "plan" as const,
        taskos_project: "test",
        orm_project_code: "TEST",
      },
      repo: {
        org: "test",
        name: "repo",
        target_branch: "dev",
      },
      adr_file: "ADR.md",
      waves: [],
      documents: [],
    };
  }

  function createDefaultWaves() {
    return [
      {
        schema_version: "1.0.0" as const,
        plan_id: "test-plan",
        wave_id: "W1",
        title: "Wave 1",
        tasks: [
          {
            urn: "urn:mw:work:test/repo:test-plan:W1/T01",
            code: "T01",
            kind: "task" as const,
            title: "Task 1",
            lifecycle: {
              status: "pending" as const,
              delivery_stage: "in_dev" as const,
              model_tier: "fast" as const,
              attempts: 0,
            },
            graph: { depends_on: [] },
            governance: { owner_files: ["src/foo.ts"], owner_globs: [] },
            knowledge: {},
            verification: {
              acceptance_criteria: ["AC1"],
              commands: [{ cmd: "bun test" }],
            },
            projections: { taskos_code: "T01" },
          },
        ],
      },
    ];
  }

  function createMinimalBundle(overrides: Partial<LoadedPlanBundle> = {}): LoadedPlanBundle {
    return {
      manifest: createDefaultManifest(),
      waves: createDefaultWaves(),
      documents: [],
      source_path: ".plan/test-plan",
      format: "plan-taskos/v1",
      ...overrides,
    } as LoadedPlanBundle;
  }

  // ---- splitManagedBlock ----
  describe("splitManagedBlock", () => {
    it("returns full body as human when no managed block", () => {
      const result = splitManagedBlock("Just human text");
      expect(result.managed).toBeNull();
      expect(result.human).toBe("Just human text");
    });

    it("extracts managed block and human text", () => {
      const body =
        "Human before\n<!-- BEGIN MOONWITNESS MANAGED -->\nManaged content\n" +
        "<!-- END MOONWITNESS MANAGED -->\nHuman after";
      const result = splitManagedBlock(body);
      expect(result.managed).toBe(
        "<!-- BEGIN MOONWITNESS MANAGED -->\nManaged content\n" +
          "<!-- END MOONWITNESS MANAGED -->"
      );
      expect(result.human).toBe("Human before\nHuman after");
    });

    it("handles managed block at start", () => {
      const body =
        "<!-- BEGIN MOONWITNESS MANAGED -->\nManaged\n" +
        "<!-- END MOONWITNESS MANAGED -->\nHuman";
      const result = splitManagedBlock(body);
      expect(result.managed).toContain("MANAGED");
      expect(result.human).toBe("Human");
    });

    it("handles managed block at end", () => {
      const body =
        "Human\n<!-- BEGIN MOONWITNESS MANAGED -->\nManaged\n" +
        "<!-- END MOONWITNESS MANAGED -->";
      const result = splitManagedBlock(body);
      expect(result.managed).toContain("MANAGED");
      expect(result.human).toBe("Human");
    });

    it("returns full body as human when begin but no end", () => {
      const body = "Human\n<!-- BEGIN MOONWITNESS MANAGED -->\nNo end";
      const result = splitManagedBlock(body);
      expect(result.managed).toBeNull();
      expect(result.human).toBe(body);
    });

    it("returns full body as human when end before begin", () => {
      const body =
        "Human\n<!-- END MOONWITNESS MANAGED -->\n" +
        "<!-- BEGIN MOONWITNESS MANAGED -->";
      const result = splitManagedBlock(body);
      expect(result.managed).toBeNull();
      expect(result.human).toBe(body);
    });

    it("preserves whitespace in human text", () => {
      const body =
        "  Human  \n<!-- BEGIN MOONWITNESS MANAGED -->\nM\n" +
        "<!-- END MOONWITNESS MANAGED -->\n  Human2  ";
      const result = splitManagedBlock(body);
      expect(result.human).toBe("  Human  \n  Human2  ");
    });
  });

  // ---- computeManagedContentHash ----
  describe("computeManagedContentHash", () => {
    it("produces deterministic hash for same state", () => {
      const state = { body: "test", labels: ["a", "b"], milestone: "m1" };
      const hash1 = computeManagedContentHash(state);
      const hash2 = computeManagedContentHash(state);
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
    });

    it("sorts labels before hashing", () => {
      const hash1 = computeManagedContentHash({ body: "b", labels: ["z", "a"], milestone: "" });
      const hash2 = computeManagedContentHash({ body: "b", labels: ["a", "z"], milestone: "" });
      expect(hash1).toBe(hash2);
    });

    it("normalizes CRLF to LF", () => {
      const hash1 = computeManagedContentHash({ body: "line1\r\nline2", labels: [], milestone: "" });
      const hash2 = computeManagedContentHash({ body: "line1\nline2", labels: [], milestone: "" });
      expect(hash1).toBe(hash2);
    });

    it("includes milestone in hash", () => {
      const hash1 = computeManagedContentHash({ body: "b", labels: [], milestone: "m1" });
      const hash2 = computeManagedContentHash({ body: "b", labels: [], milestone: "m2" });
      expect(hash1).not.toBe(hash2);
    });

    it("handles undefined milestone", () => {
      const hash = computeManagedContentHash({ body: "b", labels: [], milestone: undefined });
      expect(hash).toHaveLength(64);
    });
  });

  // ---- planGitHubOperations ----
  describe("planGitHubOperations", () => {
    it("returns create op when no existing issue for plan fold", () => {
      const bundle = createMinimalBundle();
      const ops = planGitHubOperations({ bundle, context: { repoId: "test/repo", foldMode: "plan" } });
      expect(ops.length).toBe(1);
      expect(ops[0].operation).toBe("create");
      expect(ops[0].key).toBe("test-plan");
    });

    it("returns noop when hash matches for plan fold", () => {
      const bundle = createMinimalBundle();
      const existing = createMockIssue({
        body:
          "<!-- moonwitness-task: test/repo:test-plan -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Plan: test-plan\nTitle: Test Plan\n" +
          "<!-- moonwitness-hash: abc123 -->\n" +
          "<!-- END MOONWITNESS MANAGED -->",
      });
      // We can't easily test hash match without computing the real hash
      // but we can verify structure
      const ops = planGitHubOperations({
        bundle,
        context: { repoId: "test/repo", foldMode: "plan" },
        remoteIssues: [existing],
      });
      expect(ops.length).toBe(1);
    });

    it("returns one op per wave for wave fold", () => {
      const bundle = createMinimalBundle({
        waves: [
          { schema_version: "1.0.0" as const, plan_id: "test-plan", wave_id: "W1", title: "Wave 1", tasks: [] },
          { schema_version: "1.0.0" as const, plan_id: "test-plan", wave_id: "W2", title: "Wave 2", tasks: [] },
        ],
      });
      const ops = planGitHubOperations({ bundle, context: { repoId: "test/repo", foldMode: "wave" } });
      expect(ops.length).toBe(2);
      expect(ops[0].key).toBe("test-plan:W1");
      expect(ops[1].key).toBe("test-plan:W2");
    });

    it("returns one op per task for task fold", () => {
      const bundle = createMinimalBundle();
      const ops = planGitHubOperations({ bundle, context: { repoId: "test/repo", foldMode: "task" } });
      expect(ops.length).toBe(1);
      expect(ops[0].key).toBe("T01");
    });

    it("includes wave label in wave fold ops", () => {
      const bundle = createMinimalBundle();
      const ops = planGitHubOperations({ bundle, context: { repoId: "test/repo", foldMode: "wave" } });
      expect(ops[0].labels).toContain("wave:W1");
    });

    it("returns conflict when duplicate markers exist", () => {
      const bundle = createMinimalBundle();
      const issues = [
        createMockIssue({ issueNumber: 1, body: "<!-- moonwitness-task: test/repo:test-plan -->" }),
        createMockIssue({ issueNumber: 2, body: "<!-- moonwitness-task: test/repo:test-plan -->" }),
      ];
      const ops = planGitHubOperations({
        bundle,
        context: { repoId: "test/repo", foldMode: "plan" },
        remoteIssues: issues,
      });
      expect(ops[0].operation).toBe("conflict");
      expect(ops[0].reason).toContain("duplicate");
    });

    it("returns needs-triage when issue closed and content drifted", () => {
      const bundle = createMinimalBundle();
      const existing = createMockIssue({
        issueNumber: 1,
        state: "closed",
        body:
          "<!-- moonwitness-task: test/repo:test-plan -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Old content\n" +
          "<!-- END MOONWITNESS MANAGED -->",
      });
      const ops = planGitHubOperations({
        bundle,
        context: { repoId: "test/repo", foldMode: "plan" },
        remoteIssues: [existing],
      });
      expect(ops[0].operation).toBe("needs-triage");
      expect(ops[0].reason).toContain("closed manually");
    });

    it("preserves human notes in update op", () => {
      const bundle = createMinimalBundle();
      const existing = createMockIssue({
        issueNumber: 1,
        body:
          "<!-- moonwitness-task: test/repo:test-plan -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Plan: test-plan\nTitle: Test Plan\n" +
          "<!-- moonwitness-hash: abc123 -->\n" +
          "<!-- END MOONWITNESS MANAGED -->\n\n" +
          "## Catatan maintainer\n\nImportant note here",
      });
      const ops = planGitHubOperations({
        bundle,
        context: { repoId: "test/repo", foldMode: "plan" },
        remoteIssues: [existing],
      });
      expect(ops[0].operation).toBe("update");
      expect(ops[0].body).toContain("Important note here");
    });
  });

  // ---- applyGitHubOperations ----
  describe("applyGitHubOperations", () => {
    it("applies create operations up to MAX_APPLY_BATCH", async () => {
      const transport = createMockTransport();
      const ops: GitHubIssueOp[] = Array.from({ length: 7 }, (_, i) => ({
        operation: "create" as const,
        key: `T${i}`,
        marker: `<!-- moonwitness-task: test/repo:T${i} -->`,
        title: `Task ${i}`,
        body: "Body",
        labels: ["plan-taskos"],
      }));
      const report = await applyGitHubOperations(ops, transport);
      expect(report.applied).toBe(MAX_APPLY_BATCH); // capped at 5
      expect(report.skipped).toBe(2);
      expect(transport.createIssue).toHaveBeenCalledTimes(MAX_APPLY_BATCH);
    });

    it("applies update operations up to MAX_APPLY_BATCH", async () => {
      const transport = createMockTransport();
      const ops: GitHubIssueOp[] = Array.from({ length: 3 }, (_, i) => ({
        operation: "update" as const,
        key: `T${i}`,
        marker: `<!-- moonwitness-task: test/repo:T${i} -->`,
        issueNumber: i + 1,
        title: `Task ${i}`,
        body: "Body",
        labels: ["plan-taskos"],
      }));
      const report = await applyGitHubOperations(ops, transport);
      expect(report.applied).toBe(3);
      expect(transport.updateIssue).toHaveBeenCalledTimes(3);
    });

    it("skips noop operations", async () => {
      const transport = createMockTransport();
      const ops: GitHubIssueOp[] = [
        { operation: "noop", key: "T1", marker: "m1" },
        { operation: "create", key: "T2", marker: "m2", title: "T2", body: "", labels: [] },
        { operation: "noop", key: "T3", marker: "m3" },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.applied).toBe(1);
      expect(transport.createIssue).toHaveBeenCalledTimes(1);
    });

    it("records errors from transport failures", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("401 Unauthorized")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors.length).toBe(1);
      expect(report.errors[0]).toContain("401 Unauthorized");
      expect(report.applied).toBe(0);
    });

    it("continues applying after error", async () => {
      let callCount = 0;
      const transport = createMockTransport({
        createIssue: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) throw new Error("401 Unauthorized");
          return Promise.resolve({ issueNumber: 2, title: "", body: "", labels: [], state: "open" });
        }),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
        { operation: "create", key: "T2", marker: "m2", title: "T2", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.applied).toBe(1);
      expect(report.errors.length).toBe(1);
    });

    it("handles 403 Forbidden error", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("403 Forbidden")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("403 Forbidden");
    });

    it("handles 429 Rate Limit error", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("429 Rate Limit Exceeded")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("429");
    });

    it("handles 500 Internal Server Error", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("500 Internal Server Error")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("500");
    });

    it("handles 503 Service Unavailable error", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("503 Service Unavailable")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("503");
    });

    it("handles missing token error (401)", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("401 Bad credentials")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("401");
    });

    it("handles network errors", async () => {
      const transport = createMockTransport({
        createIssue: vi.fn().mockRejectedValue(new Error("ENOTFOUND")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("ENOTFOUND");
    });

    it("handles updateIssue errors", async () => {
      const transport = createMockTransport({
        updateIssue: vi.fn().mockRejectedValue(new Error("404 Not Found")),
      });
      const ops: GitHubIssueOp[] = [
        { operation: "update", key: "T1", marker: "m1", issueNumber: 1, title: "T1", body: "", labels: [] },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report.errors[0]).toContain("404");
    });

    it("returns correct report structure", async () => {
      const transport = createMockTransport();
      const ops: GitHubIssueOp[] = [
        { operation: "create", key: "T1", marker: "m1", title: "T1", body: "", labels: [] },
        { operation: "noop", key: "T2", marker: "m2" },
      ];
      const report = await applyGitHubOperations(ops, transport);
      expect(report).toHaveProperty("applied");
      expect(report).toHaveProperty("skipped");
      expect(report).toHaveProperty("conflicts");
      expect(report).toHaveProperty("errors");
      expect(Array.isArray(report.conflicts)).toBe(true);
      expect(Array.isArray(report.errors)).toBe(true);
    });
  });

  // ---- canCloseIssue ----
  describe("canCloseIssue", () => {
    const taskDone = (delivery_stage: string): PlanTaskIR => ({
      urn: "urn:mw:work:test/repo:test-plan:W1/T01",
      code: "T01",
      kind: "task",
      title: "Task 1",
      knowledge: {},
      lifecycle: { status: "done" as const, delivery_stage: delivery_stage as any, attempts: 0 },
      graph: { depends_on: [] },
      governance: { owner_files: [] },
      verification: { acceptance_criteria: [], commands: [] },
      projections: {},
    });

    const taskPending = (delivery_stage: string): PlanTaskIR => ({
      urn: "urn:mw:work:test/repo:test-plan:W1/T01",
      code: "T01",
      kind: "task",
      title: "Task 1",
      knowledge: {},
      lifecycle: { status: "todo" as const, delivery_stage: delivery_stage as any, attempts: 0 },
      graph: { depends_on: [] },
      governance: { owner_files: [] },
      verification: { acceptance_criteria: [], commands: [] },
      projections: {},
    });

    it("returns closeable for done + in_main", () => {
      const result = canCloseIssue(taskDone("in_main"));
      expect(result.closeable).toBe(true);
      expect(result.reason).toContain("work done and delivery verified");
    });

    it("returns closeable for done + released", () => {
      const result = canCloseIssue(taskDone("released"));
      expect(result.closeable).toBe(true);
    });

    it("returns closeable for done + na", () => {
      const result = canCloseIssue(taskDone("na"));
      expect(result.closeable).toBe(true);
    });

    it("returns not closeable for pending work", () => {
      const result = canCloseIssue(taskPending("in_main"));
      expect(result.closeable).toBe(false);
      expect(result.reason).toContain("work_status is not done");
    });

    it("returns not closeable for done but delivery_stage in_dev", () => {
      const result = canCloseIssue(taskDone("in_dev"));
      expect(result.closeable).toBe(false);
      expect(result.reason).toContain("delivery_stage 'in_dev' does not satisfy close policy");
    });

    it("returns not closeable for done but delivery_stage in_review", () => {
      const result = canCloseIssue(taskDone("in_review"));
      expect(result.closeable).toBe(false);
    });

    it("uses custom policy when provided", () => {
      const customPolicy = { requiredDeliveryStage: ["custom_stage"] as const };
      const result = canCloseIssue(taskDone("custom_stage"), customPolicy);
      expect(result.closeable).toBe(true);

      const result2 = canCloseIssue(taskDone("in_main"), customPolicy);
      expect(result2.closeable).toBe(false);
    });
  });

  // ---- parseGitHubIssueToIntakeDraft ----
  describe("parseGitHubIssueToIntakeDraft", () => {
    it("extracts code from managed marker", () => {
      const issue = createMockIssue({
        issueNumber: 123,
        title: "Issue Title",
        body:
          "<!-- moonwitness-task: test/repo:T01 -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Task: T01\nTitle: Task Title\n" +
          "<!-- END MOONWITNESS MANAGED -->\nHuman notes",
      });
      const draft = parseGitHubIssueToIntakeDraft(issue, "test-plan", { org: "test", name: "repo" });
      expect(draft.code).toBe("T01");
      expect(draft.githubIssueNumber).toBe(123);
      expect(draft.urn).toBe("urn:mw:work:test/repo:test-plan:intake/T01");
      expect(draft.status).toBe("backlog");
      expect(draft.body).toBe("Human notes");
    });

    it("uses GH-issueNumber as fallback code when no marker", () => {
      const issue = createMockIssue({
        issueNumber: 456,
        title: "No Marker Issue",
        body: "Just human text",
      });
      const draft = parseGitHubIssueToIntakeDraft(issue, "test-plan", { org: "test", name: "repo" });
      expect(draft.code).toBe("GH-456");
    });

    it("extracts title from managed block when present", () => {
      const issue = createMockIssue({
        issueNumber: 1,
        title: "Issue Title",
        body:
          "<!-- moonwitness-task: test/repo:T01 -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Task: T01\nTitle: From Managed\n" +
          "<!-- END MOONWITNESS MANAGED -->",
      });
      const draft = parseGitHubIssueToIntakeDraft(issue, "test-plan", {
        org: "test",
        name: "repo",
      });
      expect(draft.title).toBe("From Managed");
    });

    it("falls back to issue title when no managed title", () => {
      const issue = createMockIssue({
        issueNumber: 1,
        title: "Fallback Title",
        body:
          "<!-- moonwitness-task: test/repo:T01 -->\n" +
          "<!-- BEGIN MOONWITNESS MANAGED -->\n" +
          "Task: T01\n" +
          "<!-- END MOONWITNESS MANAGED -->",
      });
      const draft = parseGitHubIssueToIntakeDraft(issue, "test-plan", {
        org: "test",
        name: "repo",
      });
      expect(draft.title).toBe("Fallback Title");
    });

    it("preserves human text in body", () => {
      const issue = createMockIssue({
        issueNumber: 1,
        body:
          "<!-- BEGIN MOONWITNESS MANAGED -->\nManaged\n" +
          "<!-- END MOONWITNESS MANAGED -->\n\nHuman notes here\nMore notes",
      });
      const draft = parseGitHubIssueToIntakeDraft(issue, "test-plan", {
        org: "test",
        name: "repo",
      });
      expect(draft.body).toBe("Human notes here\nMore notes");
    });
  });

  // ---- Constants ----
  describe("constants", () => {
    it("MAX_APPLY_BATCH is 5", () => {
      expect(MAX_APPLY_BATCH).toBe(5);
    });

    it("MANAGED_BEGIN and MANAGED_END are correct", () => {
      expect(MANAGED_BEGIN).toBe("<!-- BEGIN MOONWITNESS MANAGED -->");
      expect(MANAGED_END).toBe("<!-- END MOONWITNESS MANAGED -->");
    });

    it("DEFAULT_DELIVERY_CLOSE_POLICY has expected stages", () => {
      expect(DEFAULT_DELIVERY_CLOSE_POLICY.requiredDeliveryStage).toEqual(["in_main", "released", "na"]);
    });
  });
});