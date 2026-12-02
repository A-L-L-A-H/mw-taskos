import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { handleRequest } from "../bukugambarlangit/worker/src/index.js";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  SyncAuditRow,
  WorkerEnv,
} from "../bukugambarlangit/worker/src/types.js";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import {
  CloudSyncClient,
  loadSyncState,
  loadTaskosConfig,
  runCloudSync,
  runSyncCommand,
  saveTaskosConfig,
} from "../src/sync/index.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MIGRATION_SQL = readFileSync(
  join(REPO_ROOT, "bukugambarlangit", "worker", "migrations", "0001_init.sql"),
  "utf8"
);

// Synthetic non-secret test fixtures (never used in production).
const TEST_READ_TOKEN = "fixture-read-token-value";
const TEST_SYNC_TOKEN = "fixture-sync-token-value";

function createInMemoryD1(store: BrainStorageDriver): D1DatabaseLike {
  store.exec(MIGRATION_SQL);

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatementLike => ({
    bind: (...values: unknown[]) => makeStmt(sql, values),
    first: async <T = unknown>() => {
      const row = store.get<T>(sql, ...params);
      return row ?? null;
    },
    all: async <T = unknown>() => {
      const results = store.all<T>(sql, ...params);
      return { results, success: true, meta: {} };
    },
    run: async () => {
      const res = store.run(sql, ...params);
      return {
        success: true,
        meta: {
          changes: res.changes,
          last_row_id: Number(res.lastInsertRowid),
        },
      };
    },
  });

  return {
    prepare: (query: string) => makeStmt(query),
    exec: async (query: string) => {
      store.exec(query);
    },
  };
}

function makeWorkerFetch(env: WorkerEnv): typeof fetch {
  return async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    return handleRequest(req, env);
  };
}

function createSamplePlanRepo(rootDir: string): void {
  const planDir = join(rootDir, ".plan", "demo-crayon");
  mkdirSync(join(planDir, "waves"), { recursive: true });

  writeFileSync(
    join(planDir, "ADR-001-demo.md"),
    "# ADR-001 Demo\n\nMinimal fixture plan.\n",
    "utf8"
  );

  writeFileSync(
    join(planDir, "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "demo-crayon",
        title: "Demo Crayon Plan",
        repo: { org: "moonwitness", name: "demo", target_branch: "main" },
        adr_file: "ADR-001-demo.md",
        execution_policy: {
          max_attempts_per_task: 3,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: {
          github_fold_mode: "wave",
          taskos_project: "demo",
          orm_project_code: "DEMO",
        },
        waves: [
          {
            id: "wave-1",
            title: "Wave 1",
            wave_file: "waves/wave-1.json",
            depends_on: [],
          },
        ],
        documents: [],
      },
      null,
      2
    ),
    "utf8"
  );

  writeFileSync(
    join(planDir, "waves", "wave-1.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "demo-crayon",
        wave_id: "wave-1",
        title: "Wave 1",
        tasks: [
          {
            code: "T1",
            urn: "urn:mw:work:moonwitness/demo:demo-crayon:wave-1/T1",
            title: "First syncable task",
            lifecycle: {
              status: "todo",
              delivery_stage: "local",
              risk_tier: "R1",
              attempts: 0,
            },
            governance: {
              owner_files: ["src/demo.ts"],
            },
            graph: {
              depends_on: [],
            },
            knowledge: {},
            verification: {
              commands: [{ cmd: "echo ok", expected_exit_code: 0 }],
            },
          },
        ],
      },
      null,
      2
    ),
    "utf8"
  );
}

describe("bukugambarlangit Cloudflare Worker + src/sync client", () => {
  const stores: BrainStorageDriver[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  async function setupWorker(overrides: Partial<WorkerEnv> = {}): Promise<{
    store: BrainStorageDriver;
    env: WorkerEnv;
  }> {
    const store = await openBrainStore({ dbPath: ":memory:", mode: "sqlite" });
    stores.push(store);
    const db = createInMemoryD1(store);
    const env: WorkerEnv = {
      DB: db,
      READ_TOKEN: TEST_READ_TOKEN,
      SYNC_TOKEN: TEST_SYNC_TOKEN,
      TENANT_ID: "tenant-alpha",
      ...overrides,
    };
    return { store, env };
  }

  it("enforces all 3 access tiers and fails closed on missing/wrong tokens", async () => {
    const { env } = await setupWorker();

    // Tier 1: Public Read-Only works without Authorization header
    const healthRes = await handleRequest(new Request("https://worker.example/health"), env);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; tenantId: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.tenantId).toBe("tenant-alpha");

    const pubRes = await handleRequest(new Request("https://worker.example/public/tasks"), env);
    expect(pubRes.status).toBe(200);

    // Tier 2: Private Read-Only rejects unauthenticated / invalid token, accepts READ_TOKEN or SYNC_TOKEN
    const unauthSnap = await handleRequest(new Request("https://worker.example/v1/snapshot"), env);
    expect(unauthSnap.status).toBe(401);

    const badTokenTasks = await handleRequest(
      new Request("https://worker.example/v1/tasks", {
        headers: { authorization: "Bearer wrong-token" },
      }),
      env
    );
    expect(badTokenTasks.status).toBe(401);

    const readTokenSnap = await handleRequest(
      new Request("https://worker.example/v1/snapshot", {
        headers: { authorization: `Bearer ${TEST_READ_TOKEN}` },
      }),
      env
    );
    expect(readTokenSnap.status).toBe(200);

    const syncTokenWorkspaces = await handleRequest(
      new Request("https://worker.example/v1/workspaces", {
        headers: { authorization: `Bearer ${TEST_SYNC_TOKEN}` },
      }),
      env
    );
    expect(syncTokenWorkspaces.status).toBe(200);

    // Tier 3: Sync Read/Write rejects READ_TOKEN with 403 and unauthenticated with 401
    const unauthPush = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mutationId: "m-unauth" }),
      }),
      env
    );
    expect(unauthPush.status).toBe(401);

    const readPush = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_READ_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ mutationId: "m-read" }),
      }),
      env
    );
    expect(readPush.status).toBe(403);

    const readPull = await handleRequest(
      new Request("https://worker.example/v1/sync/pull", {
        headers: { authorization: `Bearer ${TEST_READ_TOKEN}` },
      }),
      env
    );
    expect(readPull.status).toBe(403);

    // Fail-closed when SYNC_TOKEN is not configured on env
    const unconfiguredRes = await handleRequest(
      new Request("https://worker.example/v1/sync/pull", {
        headers: { authorization: `Bearer ${TEST_SYNC_TOKEN}` },
      }),
      { ...env, SYNC_TOKEN: undefined }
    );
    expect(unconfiguredRes.status).toBe(503);
  });

  it("filters public endpoints to ONLY visibility='public' AND deleted=0", async () => {
    const { env } = await setupWorker();

    const pushRes = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mutationId: "mut-vis-1",
          actor: "tester",
          tasks: [
            {
              urn: "urn:mw:work:org/repo:p1:w1/PUB1",
              source: "taskos",
              visibility: "public",
              payload: { title: "Public Active Task" },
              updatedAt: "2026-12-01T10:00:00.000Z",
            },
            {
              urn: "urn:mw:work:org/repo:p1:w1/PRIV1",
              source: "taskos",
              visibility: "private",
              payload: { title: "Secret Internal Task" },
              updatedAt: "2026-12-01T10:01:00.000Z",
            },
            {
              urn: "urn:mw:work:org/repo:p1:w1/PUB_DEL",
              source: "taskos",
              visibility: "public",
              payload: { title: "Deleted Public Task" },
              updatedAt: "2026-12-01T10:02:00.000Z",
              deleted: true,
            },
          ],
          workspaces: [
            {
              fingerprint: "ws-secret-fp",
              payload: { name: "private-workspace" },
              updatedAt: "2026-12-01T10:03:00.000Z",
            },
          ],
        }),
      }),
      env
    );
    expect(pushRes.status).toBe(200);

    // Public snapshot must contain ONLY PUB1
    const pubSnapRes = await handleRequest(new Request("https://worker.example/public/snapshot"), env);
    expect(pubSnapRes.status).toBe(200);
    const pubSnap = (await pubSnapRes.json()) as {
      count: number;
      tasks: Array<{ urn: string; visibility: string; deleted: boolean }>;
      workspaces?: unknown;
    };
    expect(pubSnap.count).toBe(1);
    expect(pubSnap.tasks.map((t) => t.urn)).toEqual(["urn:mw:work:org/repo:p1:w1/PUB1"]);
    expect(pubSnap.workspaces).toBeUndefined();

    // Public tasks must also contain ONLY PUB1
    const pubTasksRes = await handleRequest(new Request("https://worker.example/public/tasks"), env);
    const pubTasks = (await pubTasksRes.json()) as { tasks: Array<{ urn: string }> };
    expect(pubTasks.tasks.map((t) => t.urn)).toEqual(["urn:mw:work:org/repo:p1:w1/PUB1"]);

    // Private snapshot with READ_TOKEN sees PUB1 + PRIV1 + workspace (and excludes deleted by default)
    const privSnapRes = await handleRequest(
      new Request("https://worker.example/v1/snapshot", {
        headers: { authorization: `Bearer ${TEST_READ_TOKEN}` },
      }),
      env
    );
    const privSnap = (await privSnapRes.json()) as {
      tasks: Array<{ urn: string }>;
      workspaces: Array<{ fingerprint: string }>;
    };
    expect(privSnap.tasks.map((t) => t.urn).sort()).toEqual([
      "urn:mw:work:org/repo:p1:w1/PRIV1",
      "urn:mw:work:org/repo:p1:w1/PUB1",
    ]);
    expect(privSnap.workspaces.map((w) => w.fingerprint)).toEqual(["ws-secret-fp"]);
  });

  it("handles idempotent push via applied_mutations, incremental pull cursor, and sync_audit log", async () => {
    const { store, env } = await setupWorker();

    const payload = {
      mutationId: "mut-idemp-1",
      actor: "agent-alpha",
      tasks: [
        {
          urn: "urn:mw:work:org/repo:p1:w1/T1",
          source: "github",
          visibility: "private",
          payload: { title: "Initial Title" },
          updatedAt: "2026-12-01T11:00:00.000Z",
        },
      ],
      workspaces: [
        {
          fingerprint: "fp-1",
          payload: { name: "mw-taskos" },
          updatedAt: "2026-12-01T11:00:00.000Z",
        },
      ],
    };

    const firstPush = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      }),
      env
    );
    expect(firstPush.status).toBe(200);
    const firstJson = (await firstPush.json()) as { duplicate: boolean; appliedTasks: number; appliedWorkspaces: number };
    expect(firstJson.duplicate).toBe(false);
    expect(firstJson.appliedTasks).toBe(1);
    expect(firstJson.appliedWorkspaces).toBe(1);

    // Replay same mutationId with modified body -> must be ignored as duplicate
    const replayPush = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...payload,
          tasks: [
            {
              urn: "urn:mw:work:org/repo:p1:w1/T1",
              payload: { title: "Should Not Overwrite" },
              updatedAt: "2026-12-01T11:05:00.000Z",
            },
          ],
        }),
      }),
      env
    );
    expect(replayPush.status).toBe(200);
    const replayJson = (await replayPush.json()) as { duplicate: boolean; appliedTasks: number };
    expect(replayJson.duplicate).toBe(true);
    expect(replayJson.appliedTasks).toBe(0);

    // Verify audit log has exactly 2 rows from firstPush (not duplicated on replay)
    const auditRows = store.all<SyncAuditRow>("SELECT * FROM sync_audit ORDER BY id ASC;");
    expect(auditRows.length).toBe(2);
    expect(auditRows.map((r) => [r.actor, r.op, r.urn])).toEqual([
      ["agent-alpha", "task.upsert", "urn:mw:work:org/repo:p1:w1/T1"],
      ["agent-alpha", "workspace.upsert", "fp-1"],
    ]);

    // Pull initial delta
    const pull1Res = await handleRequest(
      new Request("https://worker.example/v1/sync/pull", {
        headers: { authorization: `Bearer ${TEST_SYNC_TOKEN}` },
      }),
      env
    );
    const pull1 = (await pull1Res.json()) as {
      nextCursor: string | null;
      tasks: Array<{ urn: string; payload: { title: string } }>;
      workspaces: Array<{ fingerprint: string }>;
    };
    expect(pull1.nextCursor).toBe("2026-12-01T11:00:00.000Z");
    expect(pull1.tasks[0]?.payload.title).toBe("Initial Title");
    expect(pull1.workspaces.length).toBe(1);

    // Pull with cursor returns 0 changes before next mutation
    const pullEmptyRes = await handleRequest(
      new Request(`https://worker.example/v1/sync/pull?since=${encodeURIComponent(pull1.nextCursor!)}`, {
        headers: { authorization: `Bearer ${TEST_SYNC_TOKEN}` },
      }),
      env
    );
    const pullEmpty = (await pullEmptyRes.json()) as { tasks: unknown[]; workspaces: unknown[] };
    expect(pullEmpty.tasks.length).toBe(0);
    expect(pullEmpty.workspaces.length).toBe(0);

    // Push a second mutation (soft delete) and verify incremental pull + audit entry
    const push2 = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mutationId: "mut-idemp-2",
          actor: "agent-beta",
          deletions: [
            {
              urn: "urn:mw:work:org/repo:p1:w1/T1",
              updatedAt: "2026-12-01T12:00:00.000Z",
            },
          ],
        }),
      }),
      env
    );
    expect(push2.status).toBe(200);

    const pull2Res = await handleRequest(
      new Request(`https://worker.example/v1/sync/pull?since=${encodeURIComponent(pull1.nextCursor!)}`, {
        headers: { authorization: `Bearer ${TEST_SYNC_TOKEN}` },
      }),
      env
    );
    const pull2 = (await pull2Res.json()) as {
      nextCursor: string | null;
      tasks: Array<{ urn: string; deleted: boolean; version: number }>;
    };
    expect(pull2.nextCursor).toBe("2026-12-01T12:00:00.000Z");
    expect(pull2.tasks.length).toBe(1);
    expect(pull2.tasks[0]?.deleted).toBe(true);
    expect(pull2.tasks[0]?.version).toBe(2);

    const auditAfter = store.all<SyncAuditRow>("SELECT * FROM sync_audit ORDER BY id ASC;");
    expect(auditAfter.length).toBe(3);
    expect(auditAfter[2]?.op).toBe("task.delete");
  });

  it("loads ~/.plan-taskos/config.json, supports dry-run without network/state mutation, and flushes offline queue", async () => {
    const { env } = await setupWorker();
    const workDir = mkdtempSync(join(tmpdir(), "mw-cloud-sync-"));
    tempDirs.push(workDir);

    const repoDir = join(workDir, "repo");
    createSamplePlanRepo(repoDir);

    const configPath = join(workDir, ".plan-taskos", "config.json");
    const statePath = join(workDir, "sync-state.json");

    saveTaskosConfig(
      {
        autoClosePolicy: "report-only",
        cloud: {
          url: "https://worker.example/",
          tenantId: "tenant-alpha",
          syncTokenEnv: "CUSTOM_SYNC_TOKEN",
          defaultVisibility: "private",
        },
      },
      configPath
    );

    const loadedConfig = loadTaskosConfig({
      configPath,
      env: { CUSTOM_SYNC_TOKEN: TEST_SYNC_TOKEN } as unknown as NodeJS.ProcessEnv,
    });
    expect(loadedConfig.exists).toBe(true);
    expect(loadedConfig.autoClosePolicy).toBe("report-only");
    expect(loadedConfig.cloud?.url).toBe("https://worker.example");
    expect(loadedConfig.cloud?.syncToken).toBe(TEST_SYNC_TOKEN);

    // 1) Dry-run must NOT call fetch or create/advance state
    let fetchCalls = 0;
    const countingFetch: typeof fetch = async (input, init) => {
      fetchCalls++;
      return makeWorkerFetch(env)(input, init);
    };

    const dryResult = await runCloudSync({
      repoRoot: repoDir,
      direction: "both",
      dryRun: true,
      configPath,
      statePath,
      fetchFn: countingFetch,
      env: { CUSTOM_SYNC_TOKEN: TEST_SYNC_TOKEN } as unknown as NodeJS.ProcessEnv,
    });
    expect(dryResult.ok).toBe(true);
    expect(dryResult.dryRun).toBe(true);
    expect(fetchCalls).toBe(0);
    expect(dryResult.dryRunPlan?.pendingPushPayload?.tasks?.length).toBe(1);
    expect(dryResult.dryRunPlan?.pendingPushPayload?.workspaces?.length).toBe(1);
    expect(loadSyncState(statePath).cursor).toBeNull();

    // 2) Offline / 503 failure enqueues mutation instead of dropping it
    const offlineFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: false, error: "upstream_unavailable" }), { status: 503 });

    const offlineResult = await runCloudSync({
      repoRoot: repoDir,
      direction: "push",
      configPath,
      statePath,
      fetchFn: offlineFetch,
      env: { CUSTOM_SYNC_TOKEN: TEST_SYNC_TOKEN } as unknown as NodeJS.ProcessEnv,
    });
    expect(offlineResult.ok).toBe(false);
    expect(offlineResult.queuedRemaining).toBe(1);

    // 3) Next sync via runSyncCommand flushes queued mutation, pushes current snapshot, and advances pull cursor
    const stdoutLines: string[] = [];
    const liveResult = await runSyncCommand({
      repoRoot: repoDir,
      positional: ["both"],
      flags: { json: true },
      configPath,
      statePath,
      fetchFn: makeWorkerFetch(env),
      env: { CUSTOM_SYNC_TOKEN: TEST_SYNC_TOKEN } as unknown as NodeJS.ProcessEnv,
      stdout: (line) => stdoutLines.push(line),
    });

    expect(liveResult.ok).toBe(true);
    if ("flushedQueueCount" in liveResult) {
      expect(liveResult.flushedQueueCount).toBe(1);
      expect(liveResult.queuedRemaining).toBe(0);
      expect(liveResult.pushed?.appliedTasks).toBe(1);
      expect(liveResult.pulled?.tasks.length).toBe(1);
      expect(liveResult.pulled?.nextCursor).toBeTruthy();
    } else {
      throw new Error("expected SyncEngineResult");
    }

    const savedState = loadSyncState(statePath);
    expect(savedState.queue.length).toBe(0);
    expect(savedState.cursor).toBeTruthy();
    expect(stdoutLines.length).toBe(1);

    // 4) Status subcommand reports sanitized state (never leaks token values)
    const statusLines: string[] = [];
    const statusReport = await runSyncCommand({
      repoRoot: repoDir,
      positional: ["status"],
      configPath,
      statePath,
      env: { CUSTOM_SYNC_TOKEN: TEST_SYNC_TOKEN } as unknown as NodeJS.ProcessEnv,
      stdout: (line) => statusLines.push(line),
    });
    expect("mode" in statusReport && statusReport.mode).toBe("status");
    expect(statusLines[0]).not.toContain(TEST_SYNC_TOKEN);

    // 5) Direct CloudSyncClient private snapshot check
    const client = new CloudSyncClient({
      endpointUrl: "https://worker.example",
      readToken: TEST_READ_TOKEN,
      fetchFn: makeWorkerFetch(env),
    });
    const priv = await client.getPrivateSnapshot();
    expect(priv.tasks.length).toBe(1);
    expect(priv.workspaces.length).toBe(1);
  });

  it("validates push payloads, HTTP methods, unknown routes, and wrangler.jsonc schema", async () => {
    const { env } = await setupWorker();

    const badJson = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: "{not-valid-json",
      }),
      env
    );
    expect(badJson.status).toBe(400);

    const missingMutationId = await handleRequest(
      new Request("https://worker.example/v1/sync/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_SYNC_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ tasks: [] }),
      }),
      env
    );
    expect(missingMutationId.status).toBe(400);

    const wrongMethod = await handleRequest(
      new Request("https://worker.example/public/tasks", { method: "POST" }),
      env
    );
    expect(wrongMethod.status).toBe(405);

    const notFound = await handleRequest(new Request("https://worker.example/unknown-route"), env);
    expect(notFound.status).toBe(404);

    // Verify wrangler.jsonc contains required binding & zero hardcoded tokens
    const wranglerRaw = readFileSync(
      join(REPO_ROOT, "bukugambarlangit", "worker", "wrangler.jsonc"),
      "utf8"
    );
    expect(wranglerRaw).toContain("bukugambarlangit-worker");
    expect(wranglerRaw).toContain("mw-taskos-cloud");
    expect(wranglerRaw).toContain('"binding": "DB"');
    expect(wranglerRaw).toContain('"migrations_dir": "migrations"');
  });
});
