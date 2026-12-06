import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { callTool, type ToolContext } from "../src/mcp/tools.js";
import { listHttpMcpTools } from "../src/mcp/http-server.js";
import { listStdioMcpTools } from "../src/mcp/stdio-server.js";
import { claimTaskLease } from "../src/runner/lease-manager.js";

async function createLargeFixturePlan(repoRoot: string, taskCount = 55): Promise<string> {
  const planId = "w2-large-plan";
  const planDir = join(repoRoot, ".plan", planId);
  const wavesDir = join(planDir, "waves");
  await mkdir(wavesDir, { recursive: true });

  const manifest = {
    schema_version: "1.0.0",
    plan_id: planId,
    title: "W2 Large Fixture Plan",
    repo: { org: "test-org", name: "test-repo", default_branch: "main" },
    execution_policy: {
      default_model_tier: "fast",
      escalation_chain: ["fast", "standard", "deep", "human"],
      max_attempts_per_task: 3,
      require_clean_scope: false,
      allow_parallel_waves: true,
    },
    waves: [
      { id: "W1", title: "Wave 1", depends_on: [] },
      { id: "W2", title: "Wave 2", depends_on: ["W1"] },
    ],
  };

  await writeFile(join(planDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  const w1Tasks = [];
  const w2Tasks = [];

  for (let i = 1; i <= taskCount; i++) {
    const isW1 = i <= 30;
    const waveId = isW1 ? "W1" : "W2";
    const code = `T${String(i).padStart(3, "0")}`;
    const status = i <= 5 ? "done" : i === 6 ? "blocked" : "todo";
    const priority = i % 3 === 0 ? "p0" : i % 3 === 1 ? "p1" : "p2";
    const dependsOn = i > 1 && i <= 10 ? [`T${String(i - 1).padStart(3, "0")}`] : [];

    const task = {
      urn: `urn:mw:work:test-org/test-repo:${planId}:${waveId}:${code}`,
      code,
      display_code: code,
      title: `Task ${code} feature slice`,
      lifecycle: {
        status,
        delivery_stage: status === "done" ? "verified" : "planned",
        priority,
        model_tier: i % 2 === 0 ? "standard" : "fast",
        risk_tier: "R1",
        attempts: 0,
      },
      graph: { depends_on: dependsOn },
      governance: {
        owner_files: [`src/mod-${i}.ts`],
        owner_globs: [],
      },
      verification: {
        acceptance_criteria: [`${code} works`],
        commands: [{ cmd: "node -e \"process.exit(0)\"" }],
      },
      projections: {},
    };

    if (isW1) w1Tasks.push(task);
    else w2Tasks.push(task);
  }

  await writeFile(
    join(wavesDir, "W1.json"),
    JSON.stringify({ schema_version: "1.0.0", wave_id: "W1", title: "Wave 1", tasks: w1Tasks }, null, 2),
    "utf8"
  );
  await writeFile(
    join(wavesDir, "W2.json"),
    JSON.stringify({ schema_version: "1.0.0", wave_id: "W2", title: "Wave 2", tasks: w2Tasks }, null, 2),
    "utf8"
  );

  return planId;
}

describe("W2.05 MCP token-sliced tools & parity", () => {
  let repoRoot: string;
  let store: BrainStorageDriver;
  let planId: string;

  beforeEach(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), "taskos-mcp-w2-"));
    store = await openBrainStore({ dbPath: ":memory:" });
    initializeBrainSchema(store);
    planId = await createLargeFixturePlan(repoRoot, 55);
  });

  afterEach(async () => {
    store.close();
    await rm(repoRoot, { recursive: true, force: true });
  });

  const makeCtx = (allowWrite = false): ToolContext => ({
    store,
    repoRoot,
    allowWrite,
  });

  it("plan_query slices and paginates a 55-task plan with compact rows", async () => {
    const res1 = await callTool("plan_query", { plan_id: planId, limit: 20, offset: 0 }, makeCtx());
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    const data1 = res1.result as {
      total: number;
      offset: number;
      limit: number;
      has_more: boolean;
      tasks: Array<Record<string, unknown>>;
    };
    expect(data1.total).toBe(55);
    expect(data1.tasks.length).toBe(20);
    expect(data1.has_more).toBe(true);
    expect(Object.keys(data1.tasks[0]!).sort()).toEqual([
      "code",
      "depends_on",
      "display_code",
      "priority",
      "status",
      "title",
      "wave_id",
    ]);

    const res2 = await callTool(
      "plan_query",
      { plan_id: planId, wave_id: "W2", priority: "p0", search: "T04" },
      makeCtx()
    );
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    const data2 = res2.result as { tasks: Array<{ wave_id: string; priority: string; code: string }> };
    expect(data2.tasks.length).toBeGreaterThan(0);
    for (const row of data2.tasks) {
      expect(row.wave_id).toBe("W2");
      expect(row.priority).toBe("p0");
      expect(row.code).toContain("T04");
    }
  });

  it("separates plan_sleep from plan_sync projection sync", async () => {
    const sleepRes = await callTool("plan_sleep", {}, makeCtx(true));
    expect(sleepRes.ok).toBe(true);
    if (sleepRes.ok) {
      expect(sleepRes.result).toHaveProperty("decayed");
      expect(sleepRes.result).toHaveProperty("proposals");
    }

    const syncOrm = await callTool("plan_sync", { plan_id: planId, target: "orm", mode: "check" }, makeCtx(true));
    expect(syncOrm.ok).toBe(true);
    if (syncOrm.ok) {
      const payload = syncOrm.result as {
        ok: boolean;
        target: string;
        mode: string;
        payload_summary: { tasks: number };
      };
      expect(payload.ok).toBe(true);
      expect(payload.target).toBe("orm");
      expect(payload.mode).toBe("check");
      expect(payload.payload_summary.tasks).toBe(55);
    }

    const syncTaskos = await callTool(
      "plan_sync",
      { plan_id: planId, target: "taskos", mode: "check" },
      makeCtx(true)
    );
    expect(syncTaskos.ok).toBe(true);
  });

  it("plan_escalate supports escalate, block, and handoff actions", async () => {
    const esc = await callTool(
      "plan_escalate",
      {
        plan_id: planId,
        task_id: "T011",
        action: "escalate",
        reason: "needs deeper reasoning",
      },
      makeCtx(true)
    );
    expect(esc.ok).toBe(true);
    if (esc.ok) {
      const r = esc.result as { action: string; model_tier: string };
      expect(r.action).toBe("escalate");
      expect(r.model_tier).toBe("standard");
    }

    const blk = await callTool(
      "plan_escalate",
      {
        plan_id: planId,
        task_id: "T012",
        action: "block",
        reason: "waiting on external API",
      },
      makeCtx(true)
    );
    expect(blk.ok).toBe(true);
    if (blk.ok) {
      const r = blk.result as { status: string };
      expect(r.status).toBe("blocked");
    }

    const handoff = await callTool(
      "plan_escalate",
      {
        plan_id: planId,
        task_id: "T013",
        action: "handoff",
        reason: "passing to specialist",
        target_tier: "deep",
      },
      makeCtx(true)
    );
    expect(handoff.ok).toBe(true);
    if (handoff.ok) {
      const r = handoff.result as { action: string; model_tier: string };
      expect(r.action).toBe("handoff");
      expect(r.model_tier).toBe("deep");
    }
  });

  it("agent_fleet returns active leases, stale leases, latest heartbeats, and detected runtimes", async () => {
    await claimTaskLease(store, {
      taskUrn: `urn:mw:work:test-org/test-repo:${planId}:W1:T011`,
      agentRuntime: "codex",
      sessionId: "sess-1",
      modelTier: "standard",
      repoRoot,
    });

    store.run(
      `INSERT INTO agent_heartbeats (heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      "hb-1",
      "codex",
      "sess-1",
      `urn:mw:work:test-org/test-repo:${planId}:W1:T011`,
      "working",
      "step 1",
      "standard",
      "2026-01-01T00:00:01.000Z"
    );
    store.run(
      `INSERT INTO agent_heartbeats (heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      "hb-2",
      "codex",
      "sess-1",
      `urn:mw:work:test-org/test-repo:${planId}:W1:T011`,
      "working",
      "step 2",
      "standard",
      "2026-01-01T00:00:05.000Z"
    );

    const fleet = await callTool("agent_fleet", {}, makeCtx());
    expect(fleet.ok).toBe(true);
    if (!fleet.ok) return;
    const data = fleet.result as {
      active_leases: unknown[];
      stale_leases: unknown[];
      heartbeats: Array<{ heartbeat_id: string; note: string }>;
      detected_runtimes: string[];
    };
    expect(data.active_leases.length).toBe(1);
    expect(Array.isArray(data.stale_leases)).toBe(true);
    expect(data.heartbeats.length).toBe(1);
    expect(data.heartbeats[0]!.heartbeat_id).toBe("hb-2");
    expect(Array.isArray(data.detected_runtimes)).toBe(true);
  });

  it("plan_dag supports wave_id, compact, and frontier_limit", async () => {
    const res = await callTool(
      "plan_dag",
      { plan_id: planId, wave_id: "W1", compact: true, frontier_limit: 3 },
      makeCtx()
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.result as {
      wave_id: string;
      frontier: string[];
      waves?: unknown;
      critical_path_length: number;
    };
    expect(data.wave_id).toBe("W1");
    expect(data.frontier.length).toBeLessThanOrEqual(3);
    expect(data.waves).toBeUndefined();
    expect(typeof data.critical_path_length).toBe("number");
  });

  it("plan_next avoids 2x duplication by default and supports markdown/both formats", async () => {
    const compact = await callTool("plan_next", { plan_id: planId, task_id: "T011" }, makeCtx());
    expect(compact.ok).toBe(true);
    if (compact.ok) {
      const r = compact.result as { brief: Record<string, unknown> };
      expect(r.brief).toBeDefined();
      expect(r.brief.renderedMarkdown).toBeUndefined();
    }

    const md = await callTool("plan_next", { plan_id: planId, task_id: "T011", format: "markdown" }, makeCtx());
    expect(md.ok).toBe(true);
    if (md.ok) {
      const r = md.result as { markdown: string; brief?: unknown };
      expect(typeof r.markdown).toBe("string");
      expect(r.brief).toBeUndefined();
    }
  });

  it("plan_graph enforces bounded default limits and supports summary_only", async () => {
    for (let i = 1; i <= 120; i++) {
      store.run(
        `INSERT INTO nodes (urn, kind, code, title, plan_id, wave_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        `urn:node:${i}`,
        i % 2 === 0 ? "task" : "file",
        `N${i}`,
        `Node ${i}`,
        planId,
        i <= 60 ? "W1" : "W2",
        i <= 10 ? "done" : "todo"
      );
    }

    const bounded = await callTool("plan_graph", { plan_id: planId }, makeCtx());
    expect(bounded.ok).toBe(true);
    if (bounded.ok) {
      const g = bounded.result as { nodes: unknown[]; total_nodes: number; truncated: boolean };
      expect(g.nodes.length).toBe(100);
      expect(g.total_nodes).toBe(120);
      expect(g.truncated).toBe(true);
    }

    const summary = await callTool("plan_graph", { plan_id: planId, summary_only: true }, makeCtx());
    expect(summary.ok).toBe(true);
    if (summary.ok) {
      const g = summary.result as {
        nodes: unknown[];
        summary: { total_nodes: number; by_kind: Record<string, number> };
      };
      expect(g.nodes.length).toBe(0);
      expect(g.summary.total_nodes).toBe(120);
      expect(g.summary.by_kind.task).toBe(60);
      expect(g.summary.by_kind.file).toBe(60);
    }
  });

  it("HTTP and Stdio MCP servers expose identical tool lists", () => {
    const httpNames = listHttpMcpTools(true).map((t) => t.name);
    const stdioNames = listStdioMcpTools(true).map((t) => t.name);
    expect(stdioNames).toEqual(httpNames);
    expect(httpNames).toContain("plan_query");
    expect(httpNames).toContain("plan_sleep");
    expect(httpNames).toContain("plan_sync");
    expect(httpNames).toContain("plan_escalate");
    expect(httpNames).toContain("plan_lint_fix");
    expect(httpNames).toContain("agent_fleet");
  });
});
