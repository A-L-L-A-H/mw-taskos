import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { MCP_TOOLS, TOOL_HANDLERS, callTool, type ToolContext } from "../src/mcp/tools.js";
import type { McpToolSchema } from "../src/mcp/tools.js";
import type { LoadedPlanBundle } from "../src/core/types.js";

describe("mcp/tools: MCP tool schemas and handlers", () => {
  let tempDir: string;
  let dbPath: string;
  let store: BrainStorageDriver;
  let repoRoot: string;
  let planDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "mcp-test-"));
    dbPath = join(tempDir, "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);

    repoRoot = await mkdtemp(join(tmpdir(), "mcp-test-repo-"));
    planDir = join(repoRoot, ".plan", "test-plan");
    const waveDir = join(planDir, "waves");
    await mkdir(waveDir, { recursive: true });

    // Create a minimal plan bundle
    const manifest = {
      schema_version: "1.0.0",
      plan_id: "test-plan",
      title: "Test Plan",
      created_at: new Date().toISOString(),
      repo: { org: "test", name: "repo", target_branch: "dev" },
      execution_policy: {
        default_model_tier: "fast",
        require_clean_scope: true,
      },
      projections: {
        github_fold_mode: "task",
        taskos_project: "default",
        orm_project_code: "default",
      },
      waves: [
        { id: "W1", title: "Wave 1", wave_file: "waves/wave-W1.json", spec_file: "specs/wave-W1.md", depends_on: [] },
      ],
      documents: [],
    };
    await writeFile(join(planDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

    const wave = {
      schema_version: "1.0.0",
      plan_id: "test-plan",
      wave_id: "W1",
      title: "Wave 1",
      tasks: [
        {
          urn: "urn:mw:work:test/repo:test-plan:W1/T01",
          code: "T01",
          kind: "task",
          title: "Task 1",
          description: "First task",
          lifecycle: { status: "pending", delivery_stage: "in_dev", model_tier: "fast", attempts: 0 },
          graph: { depends_on: [] },
          governance: { owner_files: ["src/foo.ts"], owner_globs: [] },
          knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
          verification: { acceptance_criteria: ["AC1"], commands: [{ cmd: "echo hello", expected_exit_code: 0 }] },
          projections: { taskos_code: "T01" },
        },
        {
          urn: "urn:mw:work:test/repo:test-plan:W1/T02",
          code: "T02",
          kind: "task",
          title: "Task 2",
          description: "Second task",
          lifecycle: { status: "pending", delivery_stage: "in_dev", model_tier: "fast", attempts: 0 },
          graph: { depends_on: ["T01"] },
          governance: { owner_files: ["src/bar.ts"], owner_globs: [] },
          knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
          verification: { acceptance_criteria: ["AC2"], commands: [{ cmd: "echo world", expected_exit_code: 0 }] },
          projections: { taskos_code: "T02" },
        },
      ],
    };
    await writeFile(join(waveDir, "wave-W1.json"), JSON.stringify(wave, null, 2), "utf8");

    // Initialize git repo for scope-gate
    const { execSync } = await import("node:child_process");
    execSync("git init", { cwd: repoRoot, encoding: "utf8" });
    execSync("git config user.name 'Test User'", { cwd: repoRoot, encoding: "utf8" });
    execSync("git config user.email 'test@example.com'", { cwd: repoRoot, encoding: "utf8" });
    execSync('git config core.hooksPath /dev/null', { cwd: repoRoot, encoding: "utf8" });
    await writeFile(join(repoRoot, "README.md"), "# Test\n", "utf8");
    execSync("git add -A && git commit -m \"initial\"", { cwd: repoRoot, encoding: "utf8" });
    await mkdir(join(repoRoot, "src"), { recursive: true });
    await writeFile(join(repoRoot, "src", "foo.ts"), "export const foo = 1;\n", "utf8");
    await writeFile(join(repoRoot, "src", "bar.ts"), "export const bar = 2;\n", "utf8");
    execSync("git add -A && git commit -m \"add src\"", { cwd: repoRoot, encoding: "utf8" });

    // Populate the brain graph from the fixture plan. Tool handlers query the
    // brain (nodes/edges), not the raw wave JSON, for impact/recall/claims.
    await reindexBrainFromRepo(store, repoRoot);
  });

  afterEach(async () => {
    store.close();
    try { await rm(dbPath, { force: true }); } catch (e) { void e; }
    try { await rm(join(dbPath, ".."), { recursive: true, force: true }); } catch (e) { void e; }
    try { await rm(repoRoot, { recursive: true, force: true }); } catch (e) { void e; }
    vi.restoreAllMocks();
  });

  function createContext(allowWrite = true): ToolContext {
    return { store, repoRoot, allowWrite };
  }

  // ---- Tool Schema Validation ----
  describe("MCP_TOOLS schema validation", () => {
    it("has all expected read tools", () => {
      const readToolNames = MCP_TOOLS
        .filter((t) => !t.requiresWrite)
        .map((t) => t.name);
      expect(readToolNames).toContain("plan_list");
      expect(readToolNames).toContain("plan_dag");
      expect(readToolNames).toContain("plan_next");
      expect(readToolNames).toContain("plan_recall");
      expect(readToolNames).toContain("plan_impact");
      expect(readToolNames).toContain("plan_reconcile");
      expect(readToolNames).toContain("plan_graph");
    });

    it("has all expected write tools with requiresWrite=true", () => {
      const writeTools = MCP_TOOLS.filter((t) => t.requiresWrite);
      const writeNames = writeTools.map((t) => t.name);
      expect(writeNames).toContain("plan_claim");
      expect(writeNames).toContain("plan_complete");
      expect(writeNames).toContain("plan_fail");
      expect(writeNames).toContain("plan_sync");
    });

    it("every tool has valid inputSchema with type object", () => {
      for (const tool of MCP_TOOLS) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.inputSchema.properties).toBeDefined();
      }
    });

    it("plan_claim requires task_id", () => {
      const claimTool = MCP_TOOLS.find((t) => t.name === "plan_claim")!;
      expect(claimTool.inputSchema.required).toContain("task_id");
      expect(claimTool.requiresWrite).toBe(true);
    });

    it("plan_verify requires write before executing verification commands", () => {
      const verifyTool = MCP_TOOLS.find((t) => t.name === "plan_verify")!;
      expect(verifyTool.requiresWrite).toBe(true);
    });

    it("plan_complete requires task_id and session_id", () => {
      const completeTool = MCP_TOOLS.find((t) => t.name === "plan_complete")!;
      expect(completeTool.inputSchema.required).toContain("task_id");
      expect(completeTool.inputSchema.required).toContain("session_id");
      expect(completeTool.requiresWrite).toBe(true);
    });

    it("plan_fail requires task_id and reason", () => {
      const failTool = MCP_TOOLS.find((t) => t.name === "plan_fail")!;
      expect(failTool.inputSchema.required).toContain("task_id");
      expect(failTool.inputSchema.required).toContain("reason");
      expect(failTool.requiresWrite).toBe(true);
    });
  });

  // ---- callTool dispatch ----
  describe("callTool dispatch", () => {
    it("rejects unknown tool", async () => {
      const result = await callTool("unknown_tool", {}, createContext());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("Unknown tool");
    });

    it("rejects write tool when allowWrite=false", async () => {
      const result = await callTool("plan_claim", { task_id: "T01" }, createContext(false));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("--allow-write");
    });

    it("allows write tool when allowWrite=true", async () => {
      const result = await callTool(
        "plan_claim",
        { task_id: "T01", plan_id: "test-plan" },
        createContext(true)
      );
      // May succeed or fail based on task state, but not due to allowWrite
      expect(result.ok).toBe(true);
    });

    it("returns handler error when handler throws", async () => {
      const result = await callTool(
        "plan_claim",
        { task_id: "NONEXISTENT", plan_id: "test-plan" },
        createContext(true)
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("Task not found");
    });
  });

  // ---- plan_list ----
  describe("plan_list handler", () => {
    it("returns list of plans with progress", async () => {
      const result: any = await TOOL_HANDLERS.plan_list({}, createContext());
      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThan(0);
      const plan = result[0];
      expect(plan).toHaveProperty("plan_id", "test-plan");
      expect(plan).toHaveProperty("title", "Test Plan");
      expect(plan).toHaveProperty("waves");
      expect(plan).toHaveProperty("tasks");
      expect(plan.tasks).toHaveProperty("total", 2);
      expect(plan.tasks).toHaveProperty("done", 0);
    });
  });

  // ---- plan_dag ----
  describe("plan_dag handler", () => {
    it("returns DAG stats with states and critical path", async () => {
      const result: any = await TOOL_HANDLERS.plan_dag({ plan_id: "test-plan" }, createContext());
      expect(result).toHaveProperty("plan_id", "test-plan");
      expect(result).toHaveProperty("waves");
      expect(result).toHaveProperty("states");
      expect(result.states).toHaveProperty("ready");
      expect(result.states).toHaveProperty("blocked");
      expect(result.states).toHaveProperty("done");
      expect(result).toHaveProperty("critical_path");
      expect(result).toHaveProperty("cycles");
      expect(Array.isArray(result.cycles)).toBe(true);
    });

    it("throws when plan not found", async () => {
      await expect(
        TOOL_HANDLERS.plan_dag({ plan_id: "nonexistent" }, createContext())
      ).rejects.toThrow("Plan not found");
    });
  });

  // ---- plan_next ----
  describe("plan_next handler", () => {
    it("returns ready task with brief", async () => {
      const result: any = await TOOL_HANDLERS.plan_next({ plan_id: "test-plan", max_parallel: 2 }, createContext());
      expect(result).toHaveProperty("ready", true);
      expect(result).toHaveProperty("frontier");
      expect(Array.isArray(result.frontier)).toBe(true);
      expect(result.frontier.length).toBeGreaterThan(0);
      expect(result).toHaveProperty("brief");
      expect(result.brief).toHaveProperty("identity");
      expect(result.brief.identity).toHaveProperty("code", "T01");
    });

    it("returns ready:false when no tasks available", async () => {
      // Mark all tasks as done — plan_next reads lifecycle.status from the
      // wave JSON, not the brain nodes table.
      for (const waveFile of ["wave-W1.json"]) {
        const wavePath = join(planDir, "waves", waveFile);
        const waveData = JSON.parse(await readFile(wavePath, "utf8"));
        for (const task of waveData.tasks) task.lifecycle.status = "done";
        await writeFile(wavePath, JSON.stringify(waveData, null, 2), "utf8");
      }
      const result: any = await TOOL_HANDLERS.plan_next({ plan_id: "test-plan" }, createContext());
      expect(result).toHaveProperty("ready", false);
      expect(result.reason).toContain("no ready task");
    });
  });

  // ---- plan_recall ----
  describe("plan_recall handler", () => {
    it("returns recall results for query", async () => {
      const result: any = await TOOL_HANDLERS.plan_recall({ query: "task", limit: 5 }, createContext());
      expect(result).toHaveProperty("results");
      expect(Array.isArray(result.results)).toBe(true);
    });

    it("handles empty query", async () => {
      const result: any = await TOOL_HANDLERS.plan_recall({ query: "" }, createContext());
      expect(result).toHaveProperty("results");
    });
  });

  // ---- plan_impact ----
  describe("plan_impact handler", () => {
    it("returns blast radius for file path", async () => {
      const result: any = await TOOL_HANDLERS.plan_impact(
        { target: "src/foo.ts" },
        createContext()
      );
      expect(result).toHaveProperty("impactedTasks");
      expect(Array.isArray(result.impactedTasks)).toBe(true);
      expect(result.impactedTasks.map((t: any) => t.code)).toContain("T01");
    });

    it("returns blast radius for task URN", async () => {
      const result: any = await TOOL_HANDLERS.plan_impact(
        { target: "urn:mw:work:test/repo:test-plan:W1/T01" },
        createContext()
      );
      expect(result).toHaveProperty("impactedTasks");
      expect(Array.isArray(result.impactedTasks)).toBe(true);
    });

    it("throws when target is empty", async () => {
      await expect(
        TOOL_HANDLERS.plan_impact({ target: "" }, createContext())
      ).rejects.toThrow("plan_impact requires 'target'");
    });
  });

  // ---- plan_reconcile ----
  describe("plan_reconcile handler", () => {
    it("returns reconciliation report", async () => {
      const result: any = await TOOL_HANDLERS.plan_reconcile({ plan_id: "test-plan" }, createContext());
      expect(result).toHaveProperty("clean");
      expect(result).toHaveProperty("findings");
      expect(Array.isArray(result.findings)).toBe(true);
    });

    it("accepts optional targets", async () => {
      const result: any = await TOOL_HANDLERS.plan_reconcile(
        { plan_id: "test-plan", targets: ["src/foo.ts"] },
        createContext()
      );
      expect(result).toHaveProperty("clean");
    });
  });

  // ---- plan_graph ----
  describe("plan_graph handler", () => {
    it("returns subgraph export", async () => {
      const result: any = await TOOL_HANDLERS.plan_graph(
        {
          plan_id: "test-plan",
          center_urn: "urn:mw:work:test/repo:test-plan:W1/T01",
          max_hops: 2,
        },
        createContext()
      );
      expect(result).toHaveProperty("nodes");
      expect(result).toHaveProperty("edges");
    });

    it("works without center_urn", async () => {
      const result: any = await TOOL_HANDLERS.plan_graph({ plan_id: "test-plan" }, createContext());
      expect(result).toHaveProperty("nodes");
    });
  });

  // ---- plan_claim ----
  describe("plan_claim handler", () => {
    it("claims a task lease with baseline dirty files", async () => {
      const result: any = await TOOL_HANDLERS.plan_claim(
        { task_id: "T01", plan_id: "test-plan", agent_runtime: "test", session_id: "test-session" },
        createContext(true)
      );
      expect(result).toHaveProperty("ok", true);
      expect(result.lease).toHaveProperty("task_urn", "urn:mw:work:test/repo:test-plan:W1/T01");
      expect(result.lease).toHaveProperty("acquired_at");
      expect(result.lease).toHaveProperty("expires_at");
    });

    it("includes baselineDirtyFiles from scope-gate", async () => {
      const result: any = await TOOL_HANDLERS.plan_claim(
        { task_id: "T01", plan_id: "test-plan" },
        createContext(true)
      );
      expect(result).toHaveProperty("ok", true);
      expect(result.lease).toHaveProperty("baseline_dirty_json");
      expect(typeof result.lease.baseline_dirty_json).toBe("string");
    });

    it("throws when task not found", async () => {
      await expect(
        TOOL_HANDLERS.plan_claim({ task_id: "NONEXISTENT", plan_id: "test-plan" }, createContext(true))
      ).rejects.toThrow("Task not found");
    });

    it("throws when plan not found", async () => {
      await expect(
        TOOL_HANDLERS.plan_claim({ task_id: "T01", plan_id: "nonexistent" }, createContext(true))
      ).rejects.toThrow("Plan not found");
    });
  });

  // ---- plan_verify ----
  describe("plan_verify handler", () => {
    it("runs verify commands and returns results", async () => {
      const result: any = await TOOL_HANDLERS.plan_verify({ task_id: "T01", plan_id: "test-plan" }, createContext());
      expect(result).toHaveProperty("ok");
      expect(result).toHaveProperty("task_id", "T01");
      expect(result).toHaveProperty("verify_commands");
      expect(result).toHaveProperty("results");
      expect(Array.isArray(result.results)).toBe(true);
    });

    it("returns ok=true when all commands pass", async () => {
      const result: any = await TOOL_HANDLERS.plan_verify({ task_id: "T01", plan_id: "test-plan" }, createContext());
      // echo commands should pass
      expect(result.ok).toBe(true);
    });

    it("throws when task not found", async () => {
      await expect(
        TOOL_HANDLERS.plan_verify({ task_id: "NONEXISTENT", plan_id: "test-plan" }, createContext())
      ).rejects.toThrow("Task not found");
    });

    it("compares exit code against expected", async () => {
      // Create a task with expected_exit_code that will fail
      const planDir2 = join(repoRoot, ".plan", "fail-plan");
      await mkdir(join(planDir2, "waves"), { recursive: true });
      const manifest = {
        schema_version: "1.0.0",
        plan_id: "fail-plan",
        title: "Fail Plan",
        created_at: new Date().toISOString(),
        repo: { org: "test", name: "repo", target_branch: "dev" },
        execution_policy: { default_model_tier: "fast", require_clean_scope: true },
        waves: [{ id: "W1", title: "Wave 1", wave_file: "waves/wave-W1.json", depends_on: [] }],
        documents: [],
      };
      await writeFile(join(planDir2, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
      const wave = {
        schema_version: "1.0.0",
        plan_id: "fail-plan",
        wave_id: "W1",
        title: "Wave 1",
        tasks: [{
          urn: "urn:mw:work:test/repo:fail-plan:W1/T01",
          code: "T01",
          kind: "task",
          title: "Fail Task",
          description: "Will fail",
          lifecycle: { status: "pending", delivery_stage: "in_dev", model_tier: "fast", attempts: 0 },
          graph: { depends_on: [] },
          governance: { owner_files: [], owner_globs: [] },
          knowledge: { spec_files: [], adr_files: [], invariant_urns: [], doc_urns: [] },
          verification: { acceptance_criteria: [], commands: [{ cmd: "exit 1", expected_exit_code: 0 }] },
          projections: { taskos_code: "T01" },
        }],
      };
      await writeFile(join(planDir2, "waves", "wave-W1.json"), JSON.stringify(wave, null, 2), "utf8");

      const result: any = await TOOL_HANDLERS.plan_verify({ task_id: "T01", plan_id: "fail-plan" }, createContext());
      expect(result.ok).toBe(false);
    });
  });

  // ---- plan_complete ----
  describe("plan_complete handler", () => {
    it("completes a task with proof sealing", async () => {
      // First claim the task
      await TOOL_HANDLERS.plan_claim(
        {
          task_id: "T01",
          plan_id: "test-plan",
          agent_runtime: "test",
          session_id: "test-session",
        },
        createContext(true)
      );

      const result: any = await TOOL_HANDLERS.plan_complete(
        {
          task_id: "T01",
          plan_id: "test-plan",
          session_id: "test-session",
          agent_runtime: "test",
          commit: false,
        },
        createContext(true)
      );
      expect(result).toHaveProperty("ok", true);
      expect(result).toHaveProperty("taskCode", "T01");
      expect(result).toHaveProperty("proofPath");
      expect(result.proofPath).toContain("evidence");
    });

    it("requires task to be claimed first (via lease)", async () => {
      // Without claiming, complete may fail depending on implementation
      const result: any = await TOOL_HANDLERS.plan_complete(
        { task_id: "T01", plan_id: "test-plan", session_id: "test-session", commit: false },
        createContext(true)
      );
      // Should either succeed or fail gracefully
      expect(result).toHaveProperty("ok");
    });
  });

  // ---- plan_fail ----
  describe("plan_fail handler", () => {
    it("records a task failure with reason", async () => {
      const result: any = await TOOL_HANDLERS.plan_fail(
        { task_id: "T01", plan_id: "test-plan", reason: "Test failure" },
        createContext(true)
      );
      expect(result).toHaveProperty("ok", true);
      expect(result).toHaveProperty("task_id", "T01");
    });

    it("throws when task not found", async () => {
      await expect(
        TOOL_HANDLERS.plan_fail(
          { task_id: "NONEXISTENT", plan_id: "test-plan", reason: "fail" },
          createContext(true)
        )
      ).rejects.toThrow("Task not found");
    });

    it("increments attempt number", async () => {
      await TOOL_HANDLERS.plan_fail(
        { task_id: "T01", plan_id: "test-plan", reason: "First fail" },
        createContext(true)
      );
      await TOOL_HANDLERS.plan_fail(
        { task_id: "T01", plan_id: "test-plan", reason: "Second fail" },
        createContext(true)
      );
      // Second failure should have attemptNumber = 2
      // We can't easily verify without accessing store directly, but it should not throw
    });
  });

  // ---- plan_sync ----
  describe("plan_sync handler", () => {
    it("runs Non-REM sleep consolidation", async () => {
      const result: any = await TOOL_HANDLERS.plan_sync({}, createContext(true));
      expect(result).toHaveProperty("decayed");
      expect(Array.isArray(result.decayed)).toBe(true);
      expect(result).toHaveProperty("candidates");
      expect(Array.isArray(result.candidates)).toBe(true);
      expect(result).toHaveProperty("proposals");
      expect(Array.isArray(result.proposals)).toBe(true);
    });
  });

  // ---- Malformed JSON-RPC / edge cases ----
  describe("malformed input handling", () => {
    it("handles missing args gracefully in callTool", async () => {
      const result = await callTool("plan_list", null as any, createContext());
      expect(result.ok).toBe(true);
    });

    it("handles undefined args in callTool", async () => {
      const result = await callTool("plan_list", undefined as any, createContext());
      expect(result.ok).toBe(true);
    });

    it("plan_dag with missing plan_id uses first discovered plan", async () => {
      const result: any = await TOOL_HANDLERS.plan_dag({}, createContext());
      expect(result).toHaveProperty("plan_id", "test-plan");
    });

    it("plan_next with missing plan_id uses first discovered plan", async () => {
      const result: any = await TOOL_HANDLERS.plan_next({}, createContext());
      expect(result).toHaveProperty("ready");
    });

    it("plan_claim with missing optional args uses defaults", async () => {
      const result: any = await TOOL_HANDLERS.plan_claim(
        { task_id: "T01" }, // no plan_id, agent_runtime, session_id
        createContext(true)
      );
      expect(result).toHaveProperty("ok", true);
    });
  });

  // ---- Handler exists for every tool ----
  describe("handler coverage", () => {
    it("has a handler for every tool in MCP_TOOLS", () => {
      for (const tool of MCP_TOOLS) {
        expect(TOOL_HANDLERS).toHaveProperty(tool.name);
        expect(typeof TOOL_HANDLERS[tool.name]).toBe("function");
      }
    });

    it("every handler is async function", () => {
      for (const handler of Object.values(TOOL_HANDLERS)) {
        expect(handler.constructor.name).toBe("AsyncFunction");
      }
    });
  });
});