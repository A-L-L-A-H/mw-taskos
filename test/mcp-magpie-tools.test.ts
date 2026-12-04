import { afterEach, describe, expect, it } from "vitest";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { callTool, MCP_TOOLS } from "../src/mcp/tools.js";
import { resetMagpieJobsForTest, startMagpieJob } from "../src/swarm/magpie-jobs.js";

afterEach(() => {
  resetMagpieJobsForTest();
});

describe("Unified Magpie Runner MCP Tools", () => {
  it("registers all 6 unified runner tools and enforces allowWrite guards", async () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const expected of [
      "swarm_agent_run",
      "swarm_subswarm",
      "swarm_audit_diff",
      "swarm_job_status",
      "swarm_job_cancel",
      "swarm_models",
    ]) {
      expect(names.has(expected)).toBe(true);
    }

    const store = new NodeSqliteBrainStore(":memory:");
    await store.ensureDb();
    initializeBrainSchema(store);

    try {
      const deniedRun = await callTool(
        "swarm_agent_run",
        { task: "do work" },
        { store, repoRoot: process.cwd(), allowWrite: false },
      );
      expect(deniedRun.ok).toBe(false);
      if (!deniedRun.ok) expect(deniedRun.error).toContain("--allow-write");

      const deniedSub = await callTool(
        "swarm_subswarm",
        { agents: [{ name: "a", task: "x" }] },
        { store, repoRoot: process.cwd(), allowWrite: false },
      );
      expect(deniedSub.ok).toBe(false);

      const deniedCancel = await callTool(
        "swarm_job_cancel",
        { job_id: "missing" },
        { store, repoRoot: process.cwd(), allowWrite: false },
      );
      expect(deniedCancel.ok).toBe(false);

      const started = startMagpieJob({
        label: "mcp-read-check",
        fn: async () => ({ ready: true }),
      });
      await new Promise((r) => setTimeout(r, 20));

      const statusRes = await callTool(
        "swarm_job_status",
        { job_id: started.job_id },
        { store, repoRoot: process.cwd(), allowWrite: false },
      );
      expect(statusRes.ok).toBe(true);
      if (statusRes.ok) {
        expect((statusRes.result as { status: string }).status).toBe("done");
      }
    } finally {
      store.close();
    }
  });
});
