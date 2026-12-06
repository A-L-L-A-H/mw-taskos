import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GhCliIssueTransportLike } from "../src/adapters/github/index.js";
import {
  applyEscalationResolutionsToBrain,
  fetchProjectBoardSnapshot,
  listEscalationResolutionsFromBrain,
  postProjectTelemetry,
  type EscalationResolutionRecord,
  type ProjectBoardSnapshotResponse,
  type TelemetryIngestEventPayload,
} from "../src/adapters/orm-http.adapter.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore } from "../src/brain/storage.js";
import { DEFAULT_WORKSPACE_POLICY } from "../src/core/policy.js";
import { createWatchdog, runWatchdogTick } from "../src/server/watchdog.js";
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

function requestUrlToString(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function makeMockGhTransport(): GhCliIssueTransportLike {
  return {
    discoverAccounts() {
      return Promise.resolve([{ hostname: "github.com", login: "bjo163", active: true }]);
    },
    listAssignedIssues(options) {
      return Promise.resolve({
        account: options.account,
        pagesFetched: 1,
        issues: [],
        truncated: false,
      });
    },
  };
}

describe("W4.04 ORM Telemetry & HITL Escalation Poller Bridge", () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("redacts sk-* and Bearer secrets in HTTP body and sends Idempotency-Key before POST /telemetry", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    const rawEvents: TelemetryIngestEventPayload[] = [
      {
        kind: "task.escalation",
        session_key: "sess-w4-01",
        task_code: "demo.W4_04",
        agent_name: "builder-1",
        model_tier: "standard",
        status: "errored",
        attempt: 2,
        commandLine:
          "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig' --api-key=sk-proj-abc123456789xyz https://u:pass123@api.example.com",
        summary: "Failed calling endpoint with sk-live-9999888877776666 and Bearer tok_secret_abc",
        reason: "Upstream auth rejected Bearer my-top-secret-jwt-token while using sk-ant-secret987654321",
        attributes: {
          authHeader: "Bearer inline-bearer-token-xyz",
          safeCount: 3,
        },
      },
    ];

    const res = await postProjectTelemetry("demo-plan", rawEvents, {
      baseUrl: "http://127.0.0.1:4000/api/",
      idempotencyKey: "idem-w4-001",
      fetchFn: (input, init) => {
        capturedUrl = requestUrlToString(input);
        capturedMethod = init?.method ?? "GET";
        const hdrs = new Headers(init?.headers);
        capturedHeaders = Object.fromEntries(hdrs.entries());
        capturedBody = typeof init?.body === "string" ? init.body : "";
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, ingested: 1 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        );
      },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.idempotencyKey).toBe("idem-w4-001");
    expect(capturedUrl).toBe("http://127.0.0.1:4000/api/projects/demo-plan/telemetry");
    expect(capturedMethod).toBe("POST");
    expect(capturedHeaders["idempotency-key"]).toBe("idem-w4-001");
    expect(capturedHeaders["content-type"]).toBe("application/json");

    // Verify zero unredacted secrets in the captured HTTP body.
    expect(capturedBody).not.toContain("eyJhbGciOiJIUzI1NiJ9.secret.sig");
    expect(capturedBody).not.toContain("sk-proj-abc123456789xyz");
    expect(capturedBody).not.toContain("sk-live-9999888877776666");
    expect(capturedBody).not.toContain("sk-ant-secret987654321");
    expect(capturedBody).not.toContain("tok_secret_abc");
    expect(capturedBody).not.toContain("my-top-secret-jwt-token");
    expect(capturedBody).not.toContain("inline-bearer-token-xyz");
    expect(capturedBody).not.toContain("u:pass123");

    const parsed = JSON.parse(capturedBody) as {
      project_code: string;
      events: TelemetryIngestEventPayload[];
    };
    expect(parsed.project_code).toBe("demo-plan");
    expect(parsed.events).toHaveLength(1);
    const ev = parsed.events[0];
    expect(ev).toBeDefined();
    expect(ev?.commandLine).toContain("Bearer [REDACTED]");
    expect(ev?.commandLine).toContain("--api-key=[REDACTED]");
    expect(ev?.commandLine).toContain("https://[REDACTED]@api.example.com");
    expect(ev?.summary).toContain("[REDACTED]");
    expect(ev?.reason).toContain("Bearer [REDACTED]");
    expect(ev?.attributes?.authHeader).toBe("Bearer [REDACTED]");
    expect(ev?.attributes?.safeCount).toBe(3);

    // Deterministic auto-generated Idempotency-Key when not explicitly supplied.
    let autoHeader = "";
    const autoRes = await postProjectTelemetry("demo-plan", rawEvents, {
      baseUrl: "http://127.0.0.1:4000/api",
      fetchFn: (_input, init) => {
        autoHeader = new Headers(init?.headers).get("Idempotency-Key") ?? "";
        return Promise.resolve(new Response("{}", { status: 200 }));
      },
    });
    expect(autoRes.idempotencyKey).toMatch(/^telem-[0-9a-f]{32}$/);
    expect(autoHeader).toBe(autoRes.idempotencyKey);
  });

  it("fetches GET /board snapshot and gracefully returns null on 404", async () => {
    const sampleBoard: ProjectBoardSnapshotResponse = {
      project: { id: 1, code: "demo-plan", name: "Demo Plan" },
      milestones: [{ code: "demo-plan:W4", name: "Wave 4" }],
      tasks: [{ code: "demo-plan.W4_04", work_status: "in_progress" }],
      dependencies: [],
      sessions: [{ session_key: "sess-1", status: "running" }],
      escalations: [
        {
          id: 11,
          task_code: "demo-plan.W4_04",
          state: "resolved",
          decision: "retry",
          resolution_note: "Retry with deeper model tier",
          resolved_by: "operator",
          resolved_at: "2026-12-06T20:00:00.000Z",
        },
      ],
    };

    const okBoard = await fetchProjectBoardSnapshot("demo-plan", {
      baseUrl: "http://127.0.0.1:4000/api",
      fetchFn: (input) => {
        expect(requestUrlToString(input)).toBe("http://127.0.0.1:4000/api/projects/demo-plan/board");
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, data: sampleBoard }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        );
      },
    });
    expect(okBoard).toEqual(sampleBoard);

    const missingBoard = await fetchProjectBoardSnapshot("missing-plan", {
      baseUrl: "http://127.0.0.1:4000/api",
      fetchFn: () => Promise.resolve(new Response("Not Found", { status: 404 })),
    });
    expect(missingBoard).toBeNull();
  });

  it("polls GET /board and applies resolved HITL escalation decisions to SQLite Brain without touching Git files", async () => {
    const repoDir = await makeTempDir("taskos-w4-hitl-git-");
    await mkdir(join(repoDir, "docs", "roadmap"), { recursive: true });
    await mkdir(join(repoDir, ".plan", "demo"), { recursive: true });
    const roadmapPath = join(repoDir, "docs", "roadmap", "plan.json");
    const manifestPath = join(repoDir, ".plan", "demo", "manifest.json");
    const roadmapContent = JSON.stringify({ plan_id: "demo", immutable: true }, null, 2);
    const manifestContent = JSON.stringify({ plan_id: "demo", version: "2.0.0" }, null, 2);
    await writeFile(roadmapPath, roadmapContent, "utf8");
    await writeFile(manifestPath, manifestContent, "utf8");

    execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });

    const store = await openBrainStore({ mode: "sqlite", dbPath: ":memory:" });
    initializeBrainSchema(store);

    try {
      const escalations: EscalationResolutionRecord[] = [
        {
          id: 101,
          task_code: "demo.W4_01",
          task_urn: "urn:mw:work:org/repo:demo:W4/W4_01",
          session_key: "sess-1",
          state: "open",
          decision: null,
          resolution_note: null,
        },
        {
          id: 102,
          task_code: "demo.W4_02",
          task_urn: "urn:mw:work:org/repo:demo:W4/W4_02",
          session_key: "sess-2",
          state: "resolved",
          decision: "retry",
          resolution_note: "Approved retry after fixing env var",
          resolved_by: "alice",
          resolved_at: "2026-12-06T20:10:00.000Z",
        },
        {
          id: 103,
          task_code: "demo.W4_03",
          state: "dismissed",
          decision: "dismiss",
          resolution_note: "False alarm transient timeout",
          resolved_by: "bob",
          resolved_at: "2026-12-06T20:11:00.000Z",
        },
        {
          id: 104,
          task_code: "demo.W4_04",
          state: "acknowledged",
          decision: "escalate",
          resolution_note: "Investigating upstream schema",
          resolved_by: "carol",
          resolved_at: "2026-12-06T20:12:00.000Z",
        },
      ];

      const board = await fetchProjectBoardSnapshot("demo", {
        baseUrl: "http://127.0.0.1:4000/api",
        fetchFn: () =>
          Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                data: {
                  project: { code: "demo", name: "Demo" },
                  milestones: [],
                  tasks: [],
                  escalations,
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            )
          ),
      });
      expect(board).not.toBeNull();

      const applyRes = applyEscalationResolutionsToBrain(store, "demo", board!.escalations);
      expect(applyRes.applied).toBe(3);
      expect(applyRes.skipped_open).toBe(1);
      expect(applyRes.git_files_written).toEqual([]);

      const rows = listEscalationResolutionsFromBrain(store, "demo");
      expect(rows).toHaveLength(3);
      const byId = new Map(rows.map((r) => [r.escalation_id, r]));
      expect(byId.has("101")).toBe(false);
      expect(byId.get("102")).toMatchObject({
        plan_id: "demo",
        task_code: "demo.W4_02",
        state: "resolved",
        decision: "retry",
        resolution_note: "Approved retry after fixing env var",
        resolved_by: "alice",
      });
      expect(byId.get("103")).toMatchObject({
        state: "dismissed",
        decision: "dismiss",
        resolution_note: "False alarm transient timeout",
      });
      expect(byId.get("104")).toMatchObject({
        state: "acknowledged",
        decision: "escalate",
        resolution_note: "Investigating upstream schema",
      });

      // Re-applying updated decision upserts idempotently without duplicating rows.
      const reApply = applyEscalationResolutionsToBrain(store, "demo", [
        {
          id: 104,
          task_code: "demo.W4_04",
          state: "resolved",
          decision: "reassign",
          resolution_note: "Reassigned to deep tier",
          resolved_by: "carol",
          resolved_at: "2026-12-06T20:15:00.000Z",
        },
      ]);
      expect(reApply.applied).toBe(1);
      const updatedRows = listEscalationResolutionsFromBrain(store, "demo");
      expect(updatedRows).toHaveLength(3);
      const row104 = updatedRows.find((r) => r.escalation_id === "104");
      expect(row104?.state).toBe("resolved");
      expect(row104?.decision).toBe("reassign");
      expect(row104?.resolution_note).toBe("Reassigned to deep tier");

      // Split-Authority I4: Git working tree and disk spec files are untouched.
      expect(await readFile(roadmapPath, "utf8")).toBe(roadmapContent);
      expect(await readFile(manifestPath, "utf8")).toBe(manifestContent);
      const gitStatus = execFileSync("git", ["status", "--porcelain"], {
        cwd: repoDir,
        encoding: "utf8",
      });
      expect(gitStatus.trim()).toBe("");
    } finally {
      store.close();
    }
  });

  it("integrates ORM telemetry push + board escalation polling into TaskosSyncScheduler and handles unreachable API non-blockingly", async () => {
    const dir = await makeTempDir("taskos-w4-sched-");
    const cfgPath = join(dir, "config.json");
    await writeFile(
      cfgPath,
      JSON.stringify({
        cloud: {
          url: "https://bukugambarlangit-worker.example.workers.dev",
          tenantId: "default",
          syncToken: "sync-secret",
        },
      }),
      "utf8"
    );

    const store = await openBrainStore({ mode: "sqlite", dbPath: ":memory:" });
    initializeBrainSchema(store);

    try {
      const pushes: SyncPushPayload[] = [];
      const cloudClient: CloudSyncClientLike = {
        push(payload) {
          pushes.push(payload);
          return Promise.resolve({
            ok: true,
            duplicate: false,
            mutationId: payload.mutationId,
            tenantId: "default",
            appliedAt: "2026-12-06T21:00:00.000Z",
            appliedTasks: payload.tasks?.length ?? 0,
            appliedWorkspaces: payload.workspaces?.length ?? 0,
          });
        },
      };

      const seenRequests: { url: string; method: string; body?: string; idem?: string }[] = [];
      let apiReachable = true;

      const ormFetch: typeof fetch = (input, init) => {
        if (!apiReachable) {
          return Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:4000"));
        }
        const url = requestUrlToString(input);
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? init.body : undefined;
        const idem = new Headers(init?.headers).get("Idempotency-Key") ?? undefined;
        seenRequests.push({ url, method, body, idem });

        if (method === "POST" && url.endsWith("/projects/demo-plan/telemetry")) {
          return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
        }
        if (method === "GET" && url.endsWith("/projects/demo-plan/board")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                data: {
                  project: { code: "demo-plan" },
                  milestones: [],
                  tasks: [],
                  escalations: [
                    {
                      id: 501,
                      task_code: "demo-plan.T01",
                      state: "resolved",
                      decision: "retry",
                      resolution_note: "Board approved retry",
                    },
                  ],
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response("Not found", { status: 404 }));
      };

      const appliedCallbacks: EscalationResolutionRecord[][] = [];
      const scheduler = new TaskosSyncScheduler({
        configPath: cfgPath,
        transport: makeMockGhTransport(),
        client: cloudClient,
        scanFn: () => ({
          schemaVersion: "1.0.0",
          updatedAt: "2026-12-06T21:00:00.000Z",
          entries: [
            {
              path: dir,
              name: "demo-hub",
              kind: "plan-hub",
              planIds: ["demo-plan"],
              gitRepoCount: 1,
              score: 100,
              lastSeenAt: "2026-12-06T21:00:00.000Z",
            },
          ],
        }),
        collectFn: (_root, opts) =>
          Promise.resolve({
            tasks: [
              {
                urn: "urn:mw:work:org/repo:demo-plan:W4/T01",
                source: "taskos",
                visibility: opts.visibility,
                updatedAt: opts.nowIso,
                payload: { title: "Demo Task 1" },
              },
            ],
            workspaces: [],
          }),
        ormBridge: {
          baseUrl: "http://127.0.0.1:4000/api",
          planId: "demo-plan",
          store,
          fetchFn: ormFetch,
          collectTelemetryEvents: () => [
            {
              kind: "session.heartbeat",
              session_key: "sched-sess-1",
              status: "running",
              summary: "Heartbeat using sk-secret-token-999999",
            },
          ],
          onEscalationsApplied: (res) => {
            appliedCallbacks.push([...res]);
          },
        },
      });

      const okTick = await scheduler.runOnce();
      expect(okTick.ok).toBe(true);
      expect(okTick.ormBridge).toEqual({
        ok: true,
        pushedTelemetry: 1,
        appliedEscalations: 1,
        error: null,
      });
      expect(seenRequests).toHaveLength(2);
      expect(seenRequests[0]?.method).toBe("POST");
      expect(seenRequests[0]?.idem).toMatch(/^telem-/);
      expect(seenRequests[0]?.body).not.toContain("sk-secret-token-999999");
      expect(seenRequests[0]?.body).toContain("[REDACTED]");
      expect(seenRequests[1]?.method).toBe("GET");
      expect(appliedCallbacks).toHaveLength(1);
      expect(listEscalationResolutionsFromBrain(store, "demo-plan")).toHaveLength(1);

      // Now make ORM API unreachable -> non-blocking! Cloud sync stays ok=true, error reported in status.ormBridge.
      apiReachable = false;
      const degradedTick = await scheduler.runOnce();
      expect(degradedTick.ok).toBe(true);
      expect(degradedTick.error).toBeNull();
      expect(degradedTick.ormBridge?.ok).toBe(false);
      expect(degradedTick.ormBridge?.error).toContain("ECONNREFUSED");
      expect(scheduler.getStatus().ormBridge?.lastError).toContain("ECONNREFUSED");
      expect(pushes).toHaveLength(2);

      // ORM-only scheduler (no GitHub cloud config) also fails gracefully without throwing.
      const ormOnlyCfg = join(dir, "orm-only-config.json");
      await writeFile(
        ormOnlyCfg,
        JSON.stringify({
          orm: {
            enabled: true,
            url: "http://127.0.0.1:4000/api",
            planId: "demo-plan",
          },
        }),
        "utf8"
      );
      const ormOnlyScheduler = new TaskosSyncScheduler({
        configPath: ormOnlyCfg,
        ormBridge: {
          store,
          fetchFn: ormFetch,
        },
      });
      const ormOnlyTick = await ormOnlyScheduler.runOnce();
      expect(ormOnlyTick.ok).toBe(false);
      expect(ormOnlyTick.error).toContain("ECONNREFUSED");
      expect(ormOnlyTick.ormBridge?.ok).toBe(false);
      expect(ormOnlyScheduler.getStatus().ormBridge?.lastError).toContain("ECONNREFUSED");
    } finally {
      store.close();
    }
  });

  it("supports optional Watchdog onPostTick hook cleanly without altering Watchdog behavior", async () => {
    const repoDir = await makeTempDir("taskos-w4-watchdog-hook-");
    const store = await openBrainStore({ mode: "sqlite", dbPath: ":memory:" });
    initializeBrainSchema(store);

    try {
      let postTickCount = 0;
      const directTick = await runWatchdogTick(
        store,
        repoDir,
        DEFAULT_WORKSPACE_POLICY,
        "2026-12-06T21:30:00.000Z",
        {
          skipMeshPush: true,
          onPostTick: () => {
            postTickCount += 1;
            throw new Error("Simulated unreachable ORM in post-tick");
          },
        }
      );
      expect(directTick.ok).toBe(true);
      expect(postTickCount).toBe(1);

      let watchdogHookRuns = 0;
      const watchdog = createWatchdog({
        getStore: () => store,
        getRepoRoot: () => repoDir,
        startTimer: false,
        skipMeshPush: true,
        onPostTick: () => {
          watchdogHookRuns += 1;
        },
      });
      const handleTick = await watchdog.runOnce("2026-12-06T21:31:00.000Z");
      expect(handleTick.ok).toBe(true);
      expect(watchdogHookRuns).toBe(1);
      watchdog.stop();
    } finally {
      store.close();
    }
  });
});
