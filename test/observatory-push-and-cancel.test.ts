import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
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

describe("Observatory Push Target Routes & Job Cancel", () => {
  it("registers, lists, unregisters push targets and cancels running Magpie jobs", async () => {
    const repoDir = mkdtempSync(join(tmpdir(), "mw-obs-push-repo-"));
    const homeDir = mkdtempSync(join(tmpdir(), "mw-obs-push-home-"));
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;

    const store = new NodeSqliteBrainStore(":memory:");
    await store.ensureDb();
    initializeBrainSchema(store);

    const handle = await startObservatoryServer({
      repoRoot: repoDir,
      store,
      port: 0,
      host: "127.0.0.1",
      enableCloudScheduler: false,
    });
    const testTargetId = `test-push-${Date.now().toString(36)}`;
    cleanups.push(async () => {
      try {
        await fetch(`${handle.url}/api/mesh/push-unregister`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: handle.url },
          body: JSON.stringify({ targetId: testTargetId }),
        }).catch(() => {});
        await handle.close();
        store.close();
        rmSync(repoDir, { recursive: true, force: true });
        rmSync(homeDir, { recursive: true, force: true });
      } finally {
        process.env.HOME = prevHome;
        process.env.USERPROFILE = prevUserProfile;
      }
    });

    const regRes = await fetch(`${handle.url}/api/mesh/push-register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: handle.url, "X-TaskOS-Token": handle.observatoryToken },
      body: JSON.stringify({
        targetId: testTargetId,
        agent: "coordinator",
        kind: "webhook",
        endpoint: "http://127.0.0.1:49999/wakeup",
      }),
    });
    expect(regRes.status).toBe(200);

    const listRes = await fetch(`${handle.url}/api/mesh/push-targets?agent=coordinator`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      targets: Array<{ targetId: string }>;
    };
    expect(listJson.targets.some((t) => t.targetId === testTargetId)).toBe(true);

    const unregRes = await fetch(`${handle.url}/api/mesh/push-unregister`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: handle.url, "X-TaskOS-Token": handle.observatoryToken },
      body: JSON.stringify({ targetId: testTargetId }),
    });
    expect(unregRes.status).toBe(200);

    const job = startMagpieJob({
      label: "cancel-route-probe",
      fn: async ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve("cancelled"));
        }),
    });
    await Promise.resolve();

    const cancelRes = await fetch(`${handle.url}/api/swarm/jobs/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: handle.url, "X-TaskOS-Token": handle.observatoryToken },
      body: JSON.stringify({ jobId: job.job_id }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelJson = (await cancelRes.json()) as { ok: boolean; status: string };
    expect(cancelJson.ok).toBe(true);
    expect(cancelJson.status).toBe("cancelled");

    const missingCancel = await fetch(`${handle.url}/api/swarm/jobs/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: handle.url, "X-TaskOS-Token": handle.observatoryToken },
      body: JSON.stringify({ jobId: "missing-job-id" }),
    });
    expect(missingCancel.status).toBe(404);
  });
});
