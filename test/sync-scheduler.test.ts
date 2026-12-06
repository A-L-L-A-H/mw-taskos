import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { GhCliIssueTransportLike } from "../src/adapters/github/index.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import {
  TaskosSyncScheduler,
  type CloudSyncClientLike,
  type SyncPushPayload,
} from "../src/sync/index.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMockTransport(): {
  transport: GhCliIssueTransportLike;
  seenSince: Array<{ account: string; since?: string }>;
} {
  const seenSince: Array<{ account: string; since?: string }> = [];
  const transport: GhCliIssueTransportLike = {
    async discoverAccounts() {
      return [
        { hostname: "github.com", login: "bjo163", active: true },
        { hostname: "github.com", login: "BRIDGE-ALLAH", active: false },
      ];
    },
    async listAssignedIssues(options) {
      seenSince.push({ account: options.account, since: options.since });
      if (options.account === "bjo163") {
        return {
          account: options.account,
          pagesFetched: 1,
          issues: [
            {
              account: "bjo163",
              owner: "A-L-L-A-H",
              repo: "mw-taskos",
              issueNumber: 42,
              title: "Federated scheduler test issue",
              body: "Test body",
              state: "open",
              labels: ["taskos"],
              assignees: ["bjo163"],
              htmlUrl: "https://github.com/A-L-L-A-H/mw-taskos/issues/42",
              updatedAt: "2026-12-02T05:00:00Z",
            },
          ],
          truncated: false,
        };
      }
      return { account: options.account, pagesFetched: 1, issues: [], truncated: false };
    },
  };
  return { transport, seenSince };
}

describe("TaskosSyncScheduler & Observatory scheduler routes", () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("scans workspaces, polls multiple gh accounts with incremental cursor, and pushes batches", async () => {
    const dir = await makeTempDir("taskos-sched-");
    const cfgPath = join(dir, "config.json");
    await writeFile(
      cfgPath,
      JSON.stringify({
        cloud: {
          url: "https://bukugambarlangit-worker.example.workers.dev",
          tenantId: "default",
          syncToken: "sync-secret",
          defaultVisibility: "private",
        },
      }),
      "utf8"
    );

    const { transport, seenSince } = makeMockTransport();
    const pushes: SyncPushPayload[] = [];
    const client: CloudSyncClientLike = {
      async push(payload) {
        pushes.push(payload);
        return {
          ok: true,
          duplicate: false,
          mutationId: payload.mutationId,
          tenantId: "default",
          appliedAt: "2026-12-02T06:00:00Z",
          appliedTasks: payload.tasks?.length ?? 0,
          appliedWorkspaces: payload.workspaces?.length ?? 0,
        };
      },
    };

    const scheduler = new TaskosSyncScheduler({
      configPath: cfgPath,
      transport,
      client,
      batchSize: 1,
      scanFn: () => ({
        schemaVersion: "1.0.0",
        updatedAt: "2026-12-02T06:00:00Z",
        entries: [
          {
            path: dir,
            name: "demo-hub",
            kind: "plan-hub",
            planIds: ["demo-plan"],
            gitRepoCount: 1,
            score: 100,
            lastSeenAt: "2026-12-02T06:00:00Z",
          },
        ],
      }),
      collectFn: async (_root, opts) => ({
        tasks: [
          {
            urn: "urn:mw:work:org/repo:demo-plan:W0/T01",
            source: "taskos",
            visibility: opts.visibility,
            updatedAt: opts.nowIso,
            payload: { title: "Local task 1" },
          },
        ],
        workspaces: [],
      }),
    });

    const first = await scheduler.runOnce();
    expect(first.ok).toBe(true);
    expect(first.polledIssues).toBe(1);
    expect(first.syncedTasks).toBe(2);
    expect(first.syncedWorkspaces).toBe(1);
    expect(pushes.length).toBe(2); // batchSize=1 across 2 tasks
    expect(pushes[0]?.tasks?.[0]?.visibility).toBe("private");

    const status = scheduler.getStatus();
    expect(status.runs).toBe(1);
    expect(status.lastError).toBeNull();
    expect(status.lastPolledIssues).toBe(1);

    // Second run uses stored incremental `since` cursor
    const second = await scheduler.runOnce();
    expect(second.ok).toBe(true);
    const secondBjo = seenSince.filter((s) => s.account === "bjo163")[1];
    expect(secondBjo?.since).toBe("2026-12-02T05:00:00Z");
  });

  it("prevents overlapping runOnce invocations and captures errors cleanly", async () => {
    const dir = await makeTempDir("taskos-sched-lock-");
    const cfgPath = join(dir, "config.json");
    await writeFile(cfgPath, "{}", "utf8");

    let releasePush!: () => void;
    const gate = new Promise<void>((res) => {
      releasePush = res;
    });

    const { transport } = makeMockTransport();
    const slowClient: CloudSyncClientLike = {
      async push(payload) {
        await gate;
        return {
          ok: true,
          duplicate: false,
          mutationId: payload.mutationId,
          tenantId: "default",
          appliedAt: "2026-12-02T06:00:00Z",
          appliedTasks: payload.tasks?.length ?? 0,
          appliedWorkspaces: payload.workspaces?.length ?? 0,
        };
      },
    };

    const scheduler = new TaskosSyncScheduler({
      configPath: cfgPath,
      transport,
      client: slowClient,
      scanFn: () => ({
        schemaVersion: "1.0.0",
        updatedAt: "2026-12-02T06:00:00Z",
        entries: [],
      }),
    });

    const p1 = scheduler.runOnce();
    await new Promise((r) => setTimeout(r, 25));
    const skipped = await scheduler.runOnce();
    expect(skipped.skipped).toBe(true);
    expect(skipped.ok).toBe(false);

    releasePush();
    const res1 = await p1;
    expect(res1.ok).toBe(true);

    // Unconfigured cloud client without override records clean error
    const unconfigured = new TaskosSyncScheduler({ configPath: cfgPath, transport });
    const errRes = await unconfigured.runOnce();
    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain("not configured");
    expect(unconfigured.getStatus().lastError).toContain("not configured");
  });

  it("runs periodic interval ticks via start()/stop() and wires Observatory routes", async () => {
    const dir = await makeTempDir("taskos-obs-sched-");
    execSync("git init --initial-branch=main", { cwd: dir, stdio: "ignore" });
    const cfgPath = join(dir, "config.json");
    await writeFile(
      cfgPath,
      JSON.stringify({
        cloud: {
          url: "https://bukugambarlangit-worker.example.workers.dev",
          syncToken: "sync-secret",
        },
      }),
      "utf8"
    );

    const store = await openBrainStore({ dbPath: ":memory:", mode: "sqlite" });
    initializeBrainSchema(store);

    const { transport } = makeMockTransport();
    let pushCount = 0;
    const client: CloudSyncClientLike = {
      async push(payload) {
        pushCount += 1;
        return {
          ok: true,
          duplicate: false,
          mutationId: payload.mutationId,
          tenantId: "default",
          appliedAt: "2026-12-02T06:00:00Z",
          appliedTasks: payload.tasks?.length ?? 0,
          appliedWorkspaces: payload.workspaces?.length ?? 0,
        };
      },
    };

    const srv = await startObservatoryServer({
      repoRoot: dir,
      store,
      port: 0,
      configPath: cfgPath,
      registryPath: join(dir, "registry.json"),
      enableCloudScheduler: true,
      cloudSchedulerIntervalMs: 60_000,
      cloudSchedulerOptions: {
        transport,
        client,
        scanFn: () => ({
          schemaVersion: "1.0.0",
          updatedAt: "2026-12-02T06:00:00Z",
          entries: [],
        }),
      },
    });

    try {
      const statusRes = await fetch(`${srv.url}/api/scheduler/status`);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as {
        ok: boolean;
        scheduler: { enabled: boolean; runs: number; nextRunAt: string | null };
      };
      expect(statusJson.ok).toBe(true);
      expect(statusJson.scheduler.enabled).toBe(true);
      expect(statusJson.scheduler.nextRunAt).not.toBeNull();

      const runRes = await fetch(`${srv.url}/api/scheduler/run`, {
        method: "POST",
        headers: { "x-taskos-token": srv.observatoryToken },
      });
      expect(runRes.status).toBe(200);
      const runJson = (await runRes.json()) as {
        ok: boolean;
        result: { polledIssues: number; syncedTasks: number; status: { runs: number; running: boolean } };
      };
      expect(runJson.ok).toBe(true);
      expect(runJson.result.polledIssues).toBe(1);
      expect(runJson.result.syncedTasks).toBe(1);
      expect(runJson.result.status.runs).toBe(1);
      expect(runJson.result.status.running).toBe(false);
      expect(pushCount).toBe(1);

      const ghRes = await fetch(`${srv.url}/api/github/issues`);
      expect(ghRes.status).toBe(200);
      const ghJson = (await ghRes.json()) as { ok: boolean; issues: Array<{ issueNumber: number }> };
      expect(ghJson.ok).toBe(true);
      expect(ghJson.issues.some((i) => i.issueNumber === 42)).toBe(true);

      const fedRes = await fetch(`${srv.url}/api/snapshot/federated`);
      expect(fedRes.status).toBe(200);
      const fedJson = (await fedRes.json()) as {
        availableGithubAccounts: string[];
        plans: Array<{ planId: string; source?: string; total: number }>;
        tasks: Array<{ code: string; source?: string }>;
      };
      expect(fedJson.availableGithubAccounts).toContain("bjo163");
      expect(fedJson.plans.some((p) => p.planId === "github-issues" && p.total === 1)).toBe(true);
      expect(fedJson.tasks.some((t) => t.code === "#42" && t.source === "github")).toBe(true);
    } finally {
      await srv.close();
      store.close();
    }
  });
});
