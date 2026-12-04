import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
import { callTool } from "../src/mcp/tools.js";
import { postMeshMessage } from "../src/mesh/mesh-store.js";
import { resetMagpieJobsForTest, startMagpieJob } from "../src/swarm/magpie-jobs.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  resetMagpieJobsForTest();
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe("Blocking MCP Wait & Layer 2 Push Tools", () => {
  it("mesh_push_register, mesh_push_list, mesh_wait, and swarm_job_wait resolve cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mw-mcp-wait-"));
    const meshDbPath = join(dir, "mesh.sqlite");
    const store = new NodeSqliteBrainStore(":memory:");
    await store.ensureDb();
    initializeBrainSchema(store);
    cleanups.push(() => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const ctx = { repoRoot: dir, store, allowWrite: true };

    const reg = await callTool(
      "mesh_push_register",
      {
        target_id: "t-wait",
        agent: "coordinator",
        kind: "webhook",
        endpoint: "http://127.0.0.1:49998/wakeup",
        mesh_db_path: meshDbPath,
      },
      ctx,
    );
    expect(reg.ok).toBe(true);

    const listed = await callTool("mesh_push_list", { agent: "coordinator", mesh_db_path: meshDbPath }, ctx);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect((listed.result as { count: number }).count).toBe(1);
    }

    setTimeout(() => {
      void postMeshMessage(
        {
          channel: "global",
          fromSession: "worker:repo",
          fromAgent: "worker",
          fromRepo: "repo",
          text: "@coordinator ready",
          skipPush: true,
        },
        meshDbPath,
      );
    }, 60);

    const waitRes = await callTool(
      "mesh_wait",
      {
        mentions_for: "coordinator",
        since: 0,
        timeout_sec: 2,
        interval_ms: 50,
        mesh_db_path: meshDbPath,
      },
      ctx,
    );
    expect(waitRes.ok).toBe(true);
    if (waitRes.ok) {
      const payload = waitRes.result as { timedOut: boolean; messages: Array<{ fromAgent: string }> };
      expect(payload.timedOut).toBe(false);
      expect(payload.messages[0]?.fromAgent).toBe("worker");
    }

    const job = startMagpieJob({
      label: "wait-probe",
      fn: async () => {
        await new Promise((r) => setTimeout(r, 40));
        return { answer: 42 };
      },
    });
    const jobWait = await callTool(
      "swarm_job_wait",
      { job_id: job.job_id, timeout_sec: 2, interval_ms: 25 },
      ctx,
    );
    expect(jobWait.ok).toBe(true);
    if (jobWait.ok) {
      const res = jobWait.result as { status: string; timedOut: boolean; result: { answer: number } };
      expect(res.timedOut).toBe(false);
      expect(res.status).toBe("done");
      expect(res.result.answer).toBe(42);
    }
  });
});
