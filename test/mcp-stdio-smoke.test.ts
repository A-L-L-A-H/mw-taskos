import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
import { MCP_TOOLS, callTool } from "../src/mcp/tools.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe("Unified plan-taskos MCP tool registry smoke test", () => {
  it("exposes WorkGraph, Swarm, Global Mesh, and Magpie Runner tools together", () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const expected of [
      "plan_list",
      "plan_dag",
      "swarm_status",
      "mesh_announce",
      "mesh_who",
      "mesh_post",
      "mesh_read",
      "swarm_agent_run",
      "swarm_subswarm",
      "swarm_audit_diff",
      "swarm_job_status",
      "swarm_job_cancel",
      "swarm_models",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });

  it("dispatches swarm_job_status and mesh_who cleanly through callTool", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mw-mcp-smoke-"));
    const store = new NodeSqliteBrainStore(":memory:");
    await store.ensureDb();
    initializeBrainSchema(store);
    cleanups.push(() => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const jobOutcome = await callTool("swarm_job_status", {}, { repoRoot: dir, store, allowWrite: true });
    expect(jobOutcome.ok).toBe(true);
    if (jobOutcome.ok) expect(jobOutcome.result).toHaveProperty("total");

    const whoOutcome = await callTool("mesh_who", {}, { repoRoot: dir, store, allowWrite: false });
    expect(whoOutcome.ok).toBe(true);
    if (whoOutcome.ok) expect(whoOutcome.result).toHaveProperty("presence");
  });
});
