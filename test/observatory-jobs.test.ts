import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import { resetMagpieJobsForTest, startMagpieJob } from "../src/swarm/magpie-jobs.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  resetMagpieJobsForTest();
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe("Observatory Magpie Job Telemetry API", () => {
  it("lists jobs, queries by jobId, returns 404 for unknown id, and enforces loopback host", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mw-obs-jobs-"));
    const store = new NodeSqliteBrainStore(":memory:");
    await store.ensureDb();
    initializeBrainSchema(store);

    const handle = await startObservatoryServer({
      repoRoot: dir,
      store,
      port: 0,
      host: "127.0.0.1",
      enableCloudScheduler: false,
    });
    cleanups.push(async () => {
      await handle.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const job = startMagpieJob({
      label: "obs-job-probe",
      fn: async ({ log }) => {
        log("working");
        return { done: true };
      },
    });
    await new Promise((r) => setTimeout(r, 25));

    const listRes = await fetch(`${handle.url}/api/swarm/jobs`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { ok: boolean; total: number; jobs: Array<{ job_id: string }> };
    expect(listJson.ok).toBe(true);
    expect(listJson.total).toBe(1);
    expect(listJson.jobs[0]?.job_id).toBe(job.job_id);

    const detailRes = await fetch(`${handle.url}/api/swarm/jobs?jobId=${encodeURIComponent(job.job_id)}`);
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as { ok: boolean; status: string };
    expect(detailJson.status).toBe("done");

    const missingRes = await fetch(`${handle.url}/api/swarm/jobs?jobId=unknown-job`);
    expect(missingRes.status).toBe(404);

    const parsed = new URL(handle.url);
    const evilStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          hostname: parsed.hostname,
          port: Number(parsed.port),
          path: "/api/swarm/jobs",
          method: "GET",
          headers: { Host: "evil.example:4550" },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on("error", reject);
      req.end();
    });
    expect(evilStatus).toBe(403);
  });
});
