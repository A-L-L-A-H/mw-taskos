import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { listRecentHeartbeats } from "../src/cli-ops.js";
import { claimTaskLease, getActiveLease, handoffTaskLease } from "../src/runner/lease-manager.js";
import {
  createObservatoryEventBus,
  readBrainDataVersion,
  startBrainDataVersionPoller,
} from "../src/server/observatory-events.js";
import {
  startObservatoryServer,
  type ObservatoryServerHandle,
} from "../src/server/observatory-server.js";
import {
  createLoopDetector,
  filterSameTierFallbacks,
  isRateLimitError,
  runMagpieAgent,
  toolCallFingerprint,
  type ChatCompletionPayload,
} from "../src/swarm/magpie-runner.js";
import type { MagpieRouterCallOptions, MagpieRouterCaller } from "../src/swarm/magpie-jobs.js";
import { initOrTitleSwarm } from "../src/swarm/swarm-engine.js";

function rawHttpRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          });
        });
      }
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe("W3.03 + W3.04 Magpie Heartbeats, Loop Detector, Same-Tier 429 Fallback, Lease Handoff & data_version SSE", () => {
  const tempDirs: string[] = [];
  const stores: BrainStorageDriver[] = [];
  const handles: ObservatoryServerHandle[] = [];

  afterEach(async () => {
    for (const h of handles.splice(0)) await h.close();
    for (const s of stores.splice(0)) s.close();
    for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function makeTempBrain(prefix = "taskos-w3-handoff-"): Promise<{
    dir: string;
    dbPath: string;
    store: BrainStorageDriver;
  }> {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    const dbPath = join(dir, "taskos.sqlite");
    const store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
    stores.push(store);
    return { dir, dbPath, store };
  }

  describe("W3.03 Magpie loop detector, heartbeats & same-tier 429 fallback", () => {
    it("canonicalizes tool arguments in SHA-256 fingerprint and trips on N=3 identical failures", async () => {
      const h1 = toolCallFingerprint("edit_file", { b: 2, a: 1 }, "TOOL_ERROR (edit_file): TARGET_NOT_FOUND");
      const h2 = toolCallFingerprint("edit_file", { a: 1, b: 2 }, "TOOL_ERROR (edit_file): TARGET_NOT_FOUND");
      expect(h1).toBe(h2);

      const { dir, store } = await makeTempBrain("taskos-w3-loop-");
      writeFileSync(join(dir, "sample.txt"), "hello world\n", "utf8");

      // Create magpie_jobs table if not yet present on schema so per-turn progress update is tested.
      store.exec(`
        CREATE TABLE IF NOT EXISTS magpie_jobs (
          job_id TEXT PRIMARY KEY,
          parent_job_id TEXT DEFAULT '',
          parent_session TEXT DEFAULT '',
          agent_name TEXT DEFAULT '',
          depth INTEGER DEFAULT 0,
          status TEXT NOT NULL,
          model TEXT DEFAULT '',
          turns INTEGER DEFAULT 0,
          tokens_in INTEGER DEFAULT 0,
          tokens_out INTEGER DEFAULT 0,
          last_progress_at TEXT DEFAULT '',
          log_file TEXT DEFAULT '',
          error_text TEXT DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      const now = new Date().toISOString();
      store.run(
        `INSERT INTO magpie_jobs (job_id, agent_name, status, model, turns, created_at, updated_at)
         VALUES ('job-loop-1', 'loop-worker', 'running', 'tier:standard', 0, ?, ?);`,
        now,
        now
      );

      const seenToolContents: string[] = [];
      let callCount = 0;
      const mockRouter: MagpieRouterCaller = <T = unknown>(_path: string, opts?: MagpieRouterCallOptions) => {
        callCount++;
        const payload = JSON.parse(String(opts?.body ?? "{}")) as {
          messages: { role: string; content: string }[];
        };
        const lastTool = [...payload.messages].reverse().find((m) => m.role === "tool");
        if (lastTool) seenToolContents.push(lastTool.content);

        const resp: ChatCompletionPayload = {
          choices: [
            {
              message: {
                content: "",
                tool_calls: [
                  {
                    id: `tc-${callCount}`,
                    type: "function",
                    function: {
                      name: "edit_file",
                      arguments: JSON.stringify({
                        path: "sample.txt",
                        target: "NON_EXISTENT_ANCHOR",
                        replacement: "x",
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        };
        return Promise.resolve(resp as T);
      };

      const res = await runMagpieAgent({
        cwd: dir,
        task: "Edit sample.txt",
        role: "builder",
        name: "loop-worker",
        owner_files: ["sample.txt"],
        model: "tier:standard",
        model_tier: "standard",
        max_turns: 8,
        store,
        jobId: "job-loop-1",
        taskUrn: "urn:mw:task:plan-a:W3.03",
        callRouter: mockRouter,
      });

      expect(res.loop_detected).toBe(true);
      expect(res.loop_aborted).toBe(true);
      expect(res.text).toContain("STATUS: [BLOCKED]");
      expect(res.text).toContain("[LOOP_DETECTED]");
      // Turn 3 injects [LOOP_DETECTED] guidance seen by Turn 4; Turn 4 repeats identical error -> aborts.
      expect(res.turns).toBe(4);
      expect(seenToolContents.some((c) => c.includes("[LOOP_DETECTED]"))).toBe(true);

      // Per-turn heartbeats recorded in agent_heartbeats
      const heartbeats = listRecentHeartbeats(store, 20).filter((h) => h.session_id === "magpie:loop-worker");
      expect(heartbeats.length).toBeGreaterThanOrEqual(4);
      expect(heartbeats[0]?.status).toBe("blocked");

      // magpie_jobs turns updated safely
      const jobRow = store.get<{ turns: number; tokens_in: number }>(
        "SELECT turns, tokens_in FROM magpie_jobs WHERE job_id = 'job-loop-1';"
      );
      expect(jobRow?.turns).toBe(4);
      expect(jobRow?.tokens_in).toBe(400);
    });

    it("does NOT trigger loop detector on legitimate non-failing progress or changing poll outputs", async () => {
      const detector = createLoopDetector(3);
      // 4 consecutive polling calls whose output changes each turn -> never trips
      for (let i = 1; i <= 4; i++) {
        const v = detector.observeTurn(
          [{ toolName: "run_command", args: { command: "git status" }, result: `EXIT 0\nstep=${i}` }],
          0
        );
        expect(v.count).toBe(0);
        expect(v.tripped).toBe(false);
      }

      const { dir, store } = await makeTempBrain("taskos-w3-progress-");
      writeFileSync(join(dir, "a.txt"), "alpha\n", "utf8");
      writeFileSync(join(dir, "b.txt"), "beta\n", "utf8");
      writeFileSync(join(dir, "c.txt"), "gamma\n", "utf8");

      const files = ["a.txt", "b.txt", "c.txt"];
      let step = 0;
      const mockRouter: MagpieRouterCaller = <T = unknown>() => {
        step++;
        if (step <= 3) {
          const resp: ChatCompletionPayload = {
            choices: [
              {
                message: {
                  content: "",
                  tool_calls: [
                    {
                      id: `read-${step}`,
                      type: "function",
                      function: { name: "read_file", arguments: JSON.stringify({ path: files[step - 1] }) },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 10 },
          };
          return Promise.resolve(resp as T);
        }
        const doneResp: ChatCompletionPayload = {
          choices: [{ message: { content: "STATUS: [DONE]\nFILES: none\nPROOF: read 3 files\nDELTA: ok" } }],
          usage: { prompt_tokens: 60, completion_tokens: 15 },
        };
        return Promise.resolve(doneResp as T);
      };

      const res = await runMagpieAgent({
        cwd: dir,
        task: "Inspect a, b, c",
        role: "scout",
        name: "progress-scout",
        store,
        max_turns: 6,
        callRouter: mockRouter,
      });

      expect(res.loop_detected).toBeUndefined();
      expect(res.loop_aborted).toBeUndefined();
      expect(res.text).toContain("STATUS: [DONE]");
      expect(res.turns).toBe(4);
    });

    it("falls back to same-tier sibling on HTTP 429 and NEVER downgrades deep tier to 7B local", async () => {
      expect(isRateLimitError(new Error("Magpie HTTP 429 on /chat/completions: Too Many Requests"))).toBe(true);
      expect(isRateLimitError(new Error("Quota exceeded for provider"))).toBe(true);
      expect(isRateLimitError(new Error("Magpie HTTP 500 on /chat/completions: internal error"))).toBe(false);

      const filtered = filterSameTierFallbacks("deep", "anthropic/claude-opus-4", [
        "local/qwen2.5-coder:7b",
        "ollama/llama3:8b",
        "google/gemini-2.5-flash",
        "openai/gpt-5",
        "tier:fast",
      ]);
      expect(filtered).toEqual(["openai/gpt-5"]);

      const { dir } = await makeTempBrain("taskos-w3-429-");
      const attemptedModels: string[] = [];
      const mockRouter: MagpieRouterCaller = <T = unknown>(_path: string, opts?: MagpieRouterCallOptions) => {
        const body = JSON.parse(String(opts?.body ?? "{}")) as { model: string };
        attemptedModels.push(body.model);
        if (body.model === "anthropic/claude-opus-4") {
          return Promise.reject(new Error("Magpie HTTP 429 on /chat/completions: rate_limit_exceeded"));
        }
        const okResp: ChatCompletionPayload = {
          choices: [{ message: { content: "STATUS: [DONE]\nFILES: none\nPROOF: fallback ok\nDELTA: ok" } }],
          usage: { prompt_tokens: 40, completion_tokens: 10 },
        };
        return Promise.resolve(okResp as T);
      };

      const res = await runMagpieAgent({
        cwd: dir,
        task: "Deep architecture audit",
        role: "scout",
        name: "deep-auditor",
        model: "anthropic/claude-opus-4",
        model_tier: "deep",
        fallback_models: ["local/qwen-7b", "google/gemini-flash", "openai/gpt-5"],
        callRouter: mockRouter,
      });

      expect(attemptedModels).toEqual(["anthropic/claude-opus-4", "openai/gpt-5"]);
      expect(res.model).toBe("openai/gpt-5");
      expect(res.fallback_models_used).toEqual(["openai/gpt-5"]);

      // If only a 7B local fallback is configured for a deep task, 429 MUST throw RATE_LIMIT_EXHAUSTED
      const attemptedOnReject: string[] = [];
      await expect(
        runMagpieAgent({
          cwd: dir,
          task: "Deep task must not drop to 7B",
          role: "scout",
          name: "deep-no-downgrade",
          model: "anthropic/claude-opus-4",
          model_tier: "deep",
          fallback_models: ["local/qwen-7b", "ollama/mistral:7b"],
          callRouter: () => {
            attemptedOnReject.push("called");
            return Promise.reject(new Error("Magpie HTTP 429 on /chat/completions: quota exhausted"));
          },
        })
      ).rejects.toThrow(/RATE_LIMIT_EXHAUSTED/);
      expect(attemptedOnReject).toHaveLength(1);
    });
  });

  describe("W3.04 Atomic Lease Handoff (BEGIN IMMEDIATE)", () => {
    it("preserves baseline_dirty_json, rejects wrong fromSessionId, updates swarm_members & records episode", async () => {
      const { dir, store } = await makeTempBrain("taskos-w3-lease-handoff-");
      const taskUrn = "urn:mw:task:plan-w3:W3.04";
      const baseline = ["src/preexisting-dirty.ts", "README.md"];

      const baseMs = Date.now();
      const t0 = new Date(baseMs).toISOString();
      const t1 = new Date(baseMs + 60_000).toISOString();
      const t2 = new Date(baseMs + 120_000).toISOString();

      const claimed = await claimTaskLease(store, {
        taskUrn,
        agentRuntime: "magpie-llm",
        sessionId: "swarm-worker-a",
        modelTier: "fast",
        ttlSec: 900,
        nowIso: t0,
        repoRoot: dir,
        baselineDirtyFiles: baseline,
      });
      expect(claimed.ok).toBe(true);

      // Seed matching swarm_members rows
      store.run(
        `INSERT INTO swarm_members (name, swarm_id, role, runtime, model, model_tier, state, task_urn, last_active_at)
         VALUES ('worker-a', 'default', 'worker', 'magpie-llm', 'tier:fast', 'fast', 'working', ?, ?),
                ('worker-b', 'default', 'worker', 'claude-code', 'tier:standard', 'standard', 'waiting', '', ?);`,
        taskUrn,
        t0,
        t0
      );

      // Reject wrong fromSessionId
      const mismatch = await handoffTaskLease(store, {
        taskUrn,
        fromSessionId: "swarm-impostor",
        toSessionId: "swarm-worker-b",
        toAgentRuntime: "claude-code",
        nextModelTier: "standard",
        reason: "should fail",
        nowIso: t1,
      });
      expect(mismatch.ok).toBe(false);
      expect(mismatch.error).toBe("SESSION_MISMATCH");

      // Valid atomic handoff
      const handed = await handoffTaskLease(store, {
        taskUrn,
        fromSessionId: "swarm-worker-a",
        toSessionId: "swarm-worker-b",
        toAgentRuntime: "claude-code",
        nextModelTier: "standard",
        reason: "escalated after verify failure",
        ttlSec: 1200,
        nowIso: t1,
        repoRoot: dir,
      });
      expect(handed.ok).toBe(true);
      expect(handed.previousSessionId).toBe("swarm-worker-a");
      expect(handed.handoffCount).toBe(1);
      expect(handed.lease?.session_id).toBe("swarm-worker-b");
      expect(handed.lease?.agent_runtime).toBe("claude-code");
      expect(handed.lease?.model_tier).toBe("standard");
      expect(handed.lease?.baseline_dirty_json).toBe(JSON.stringify(baseline));

      // Verify persisted row still preserves baseline_dirty_json verbatim
      const active = getActiveLease(store, taskUrn, "swarm-worker-b");
      expect(active?.baseline_dirty_json).toBe(JSON.stringify(baseline));

      // Verify swarm_members rows were atomically updated
      const memberA = store.get<{ state: string; task_urn: string }>(
        "SELECT state, task_urn FROM swarm_members WHERE name = 'worker-a';"
      );
      const memberB = store.get<{ state: string; task_urn: string; model_tier: string }>(
        "SELECT state, task_urn, model_tier FROM swarm_members WHERE name = 'worker-b';"
      );
      expect(memberA).toEqual({ state: "waiting", task_urn: "" });
      expect(memberB).toEqual({ state: "working", task_urn: taskUrn, model_tier: "standard" });

      // Verify episodic_memory recorded the handoff
      const episodes = store.all<{ failure_pattern: string; summary_redacted: string }>(
        "SELECT failure_pattern, summary_redacted FROM episodic_memory WHERE task_urn = ?;",
        taskUrn
      );
      expect(episodes.some((e) => e.failure_pattern === "lease_handoff")).toBe(true);

      // Force supervisor handoff succeeds even with mismatched fromSessionId & increments handoffCount
      const forced = await handoffTaskLease(store, {
        taskUrn,
        fromSessionId: "ignored-due-to-force",
        toSessionId: "swarm-supervisor",
        toAgentRuntime: "antigravity",
        nextModelTier: "deep",
        reason: "supervisor intervention",
        force: true,
        nowIso: t2,
      });
      expect(forced.ok).toBe(true);
      expect(forced.previousSessionId).toBe("swarm-worker-b");
      expect(forced.handoffCount).toBe(2);
      expect(forced.lease?.baseline_dirty_json).toBe(JSON.stringify(baseline));
    });
  });

  describe("W3.04 Observatory HTTP APIs (X-TaskOS-Token gated) & PRAGMA data_version SSE poller", () => {
    it("gates POST /api/leases/handoff, /api/swarm/escalate, and /api/events/notify with X-TaskOS-Token", async () => {
      const { dir, store } = await makeTempBrain("taskos-w3-http-");
      const token = "w3-secret-token-abcdef";
      const handle = await startObservatoryServer({
        repoRoot: dir,
        store,
        port: 0,
        observatoryToken: token,
        tokenFilePath: null,
        enableCloudScheduler: false,
      });
      handles.push(handle);

      const taskUrn = "urn:mw:task:plan-w3:W3.04-HTTP";
      await claimTaskLease(store, {
        taskUrn,
        agentRuntime: "magpie-llm",
        sessionId: "sess-1",
        modelTier: "fast",
        ttlSec: 900,
        baselineDirtyFiles: ["dirty.ts"],
      });

      await initOrTitleSwarm(store, dir, { title: "W3 Test Swarm" });
      store.run(
        `INSERT INTO swarm_members (name, swarm_id, role, runtime, model, model_tier, state, task_urn, last_active_at)
         VALUES ('esc-worker', 'default', 'worker', 'magpie-llm', 'tier:fast', 'fast', 'working', ?, ?);`,
        taskUrn,
        new Date().toISOString()
      );

      // 1. Missing X-TaskOS-Token -> 401 UNAUTHORIZED on all three routes
      for (const route of ["/api/leases/handoff", "/api/swarm/escalate", "/api/events/notify"]) {
        const unauth = await rawHttpRequest({
          port: handle.port,
          method: "POST",
          path: route,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(unauth.status).toBe(401);
      }

      // 2. Valid token -> POST /api/leases/handoff succeeds and preserves baseline_dirty_json
      const handoffRes = await rawHttpRequest({
        port: handle.port,
        method: "POST",
        path: "/api/leases/handoff",
        headers: {
          "Content-Type": "application/json",
          "X-TaskOS-Token": token,
        },
        body: JSON.stringify({
          taskUrn,
          fromSessionId: "sess-1",
          toSessionId: "sess-2",
          toAgentRuntime: "claude-code",
          nextModelTier: "standard",
          reason: "http handoff test",
        }),
      });
      expect(handoffRes.status).toBe(200);
      const handoffBody = JSON.parse(handoffRes.body) as {
        ok: boolean;
        previousSessionId: string;
        handoffCount: number;
        lease: { session_id: string; baseline_dirty_json: string };
      };
      expect(handoffBody.ok).toBe(true);
      expect(handoffBody.previousSessionId).toBe("sess-1");
      expect(handoffBody.handoffCount).toBe(1);
      expect(handoffBody.lease.session_id).toBe("sess-2");
      expect(handoffBody.lease.baseline_dirty_json).toBe(JSON.stringify(["dirty.ts"]));

      // 3. Valid token -> POST /api/swarm/escalate steps fast -> standard -> deep -> human
      const esc1 = await rawHttpRequest({
        port: handle.port,
        method: "POST",
        path: "/api/swarm/escalate",
        headers: { "Content-Type": "application/json", "X-TaskOS-Token": token },
        body: JSON.stringify({ name: "esc-worker", reason: "test failure #1" }),
      });
      expect(esc1.status).toBe(200);
      const esc1Body = JSON.parse(esc1.body) as {
        ok: boolean;
        previousTier: string;
        nextTier: string;
        blockedToHuman: boolean;
      };
      expect(esc1Body.ok).toBe(true);
      expect(esc1Body.previousTier).toBe("fast");
      expect(esc1Body.nextTier).toBe("standard");
      expect(esc1Body.blockedToHuman).toBe(false);

      const esc2 = await rawHttpRequest({
        port: handle.port,
        method: "POST",
        path: "/api/swarm/escalate",
        headers: { "Content-Type": "application/json", "X-TaskOS-Token": token },
        body: JSON.stringify({ name: "esc-worker", reason: "test failure #2" }),
      });
      expect(esc2.status).toBe(200);
      expect((JSON.parse(esc2.body) as { nextTier: string }).nextTier).toBe("deep");

      const esc3 = await rawHttpRequest({
        port: handle.port,
        method: "POST",
        path: "/api/swarm/escalate",
        headers: { "Content-Type": "application/json", "X-TaskOS-Token": token },
        body: JSON.stringify({ name: "esc-worker", reason: "exhausted deep tier" }),
      });
      expect(esc3.status).toBe(200);
      const esc3Body = JSON.parse(esc3.body) as { nextTier: string; blockedToHuman: boolean };
      expect(esc3Body.nextTier).toBe("human");
      expect(esc3Body.blockedToHuman).toBe(true);

      // 4. Valid token -> POST /api/events/notify succeeds
      const notifyRes = await rawHttpRequest({
        port: handle.port,
        method: "POST",
        path: "/api/events/notify",
        headers: { "Content-Type": "application/json", "X-TaskOS-Token": token },
        body: JSON.stringify({ event: "lease:changed", source: "cli" }),
      });
      expect(notifyRes.status).toBe(200);
      expect((JSON.parse(notifyRes.body) as { ok: boolean; event: string })).toMatchObject({
        ok: true,
        event: "lease:changed",
      });
    });

    it("PRAGMA data_version poller fires on external CLI/MCP commit and NEVER self-loops on daemon writes", async () => {
      const { dir, dbPath, store: daemonStore } = await makeTempBrain("taskos-w3-dataver-");
      const externalCliStore = await openBrainStore({ dbPath, mode: "sqlite" });
      stores.push(externalCliStore);

      const initialVersion = readBrainDataVersion(daemonStore);
      expect(typeof initialVersion).toBe("number");

      const externalEvents: number[] = [];
      const poller = startBrainDataVersionPoller(
        daemonStore,
        (ver) => {
          externalEvents.push(ver);
        },
        10_000
      );

      try {
        // Daemon's OWN write must NOT bump PRAGMA data_version for daemonStore (zero self-loop!)
        daemonStore.run(
          "INSERT OR REPLACE INTO brain_meta (key, value) VALUES ('daemon_self_write', '1');"
        );
        expect(poller.pollOnce()).toBe(false);
        expect(externalEvents).toHaveLength(0);

        // External CLI/MCP process commits a write on a separate connection -> MUST trigger once!
        externalCliStore.run(
          "INSERT OR REPLACE INTO brain_meta (key, value) VALUES ('external_cli_write', '42');"
        );
        expect(poller.pollOnce()).toBe(true);
        expect(externalEvents).toHaveLength(1);
        expect(externalEvents[0]).not.toBe(initialVersion);

        // Subsequent poll without new external writes does NOT re-fire
        expect(poller.pollOnce()).toBe(false);
        expect(externalEvents).toHaveLength(1);
      } finally {
        poller.stop();
      }

      // Also verify createObservatoryEventBus integrates the data_version poller cleanly
      const triggered: string[] = [];
      const bus = createObservatoryEventBus(dir, (evt) => triggered.push(evt), 20, daemonStore, 50);
      try {
        daemonStore.run("INSERT OR REPLACE INTO brain_meta (key, value) VALUES ('daemon_write_2', '2');");
        await new Promise((r) => setTimeout(r, 120));
        expect(triggered).toHaveLength(0);

        externalCliStore.run(
          "INSERT OR REPLACE INTO brain_meta (key, value) VALUES ('external_cli_write_2', '99');"
        );
        await new Promise((r) => setTimeout(r, 150));
        expect(triggered.length).toBeGreaterThanOrEqual(1);
      } finally {
        bus.close();
      }
    });
  });
});
