import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { DEFAULT_WORKSPACE_POLICY } from "../src/core/policy.js";
import { redactArgv, redactCommandSecrets } from "../src/core/redaction.js";
import {
  createAlertingSink,
  emitLifecycleEvent,
  nullTelemetrySink,
  type PlanLifecycleEvent,
} from "../src/adapters/telemetry.adapter.js";
import { runWatchdogTick } from "../src/server/watchdog.js";
import { monitorSwarmStalls, postSwarmMessage } from "../src/swarm/message-manager.js";
import {
  getLocalHostId,
  probeLocalPidAlive,
  recordSwarmProcessIdentity,
  terminateProcessTree,
} from "../src/swarm/runtime-spawner.js";
import type { MeshPushEvent } from "../src/mesh/push-dispatcher.js";

const tempDirs: string[] = [];

async function makeTempWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "taskos-w3-watchdog-"));
  tempDirs.push(root);
  const store = await openBrainStore({ mode: "sqlite", dbPath: ":memory:" });
  initializeBrainSchema(store);
  return { root, store };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("W3.02 Secret Redaction", () => {
  it("strips sk-*, ghp_*, xoxb-*, --api-key, Bearer, KEY/TOKEN/PASSWORD, and URL user:pass@", () => {
    const raw = [
      "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def'",
      "--api-key=sk-proj-1234567890abcdef",
      "ghp_abcdefghijklmnopqrstuvwxyz1234",
      "xoxb-1234567890-abcdef123456",
      "OPENAI_KEY=supersecretval TOKEN=tok_999 PASSWORD=hunter2",
      "https://alice:s3cr3t@example.com/hook",
    ].join(" ");

    const scrubbed = redactCommandSecrets(raw);
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(scrubbed).not.toContain("sk-proj-1234567890abcdef");
    expect(scrubbed).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz1234");
    expect(scrubbed).not.toContain("xoxb-1234567890-abcdef123456");
    expect(scrubbed).not.toContain("supersecretval");
    expect(scrubbed).not.toContain("tok_999");
    expect(scrubbed).not.toContain("hunter2");
    expect(scrubbed).not.toContain("alice:s3cr3t");
    expect(scrubbed).toContain("https://[REDACTED]@example.com/hook");
    expect(scrubbed).toContain("Bearer [REDACTED]");
    // Idempotent
    expect(redactCommandSecrets(scrubbed)).toBe(scrubbed);
  });

  it("redacts argv pairs like ['--api-key', 'secret']", () => {
    const argv = ["node", "cli.js", "--api-key", "sk-live-secret9999", "--url", "https://u:p@host/x"];
    const scrubbed = redactArgv(argv);
    expect(scrubbed).toEqual([
      "node",
      "cli.js",
      "--api-key",
      "[REDACTED]",
      "--url",
      "https://[REDACTED]@host/x",
    ]);
  });
});

describe("W3.02 PID Liveness & Tree-Kill", () => {
  it("treats EPERM as alive and ESRCH as dead in probeLocalPidAlive", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      const err = new Error("operation not permitted") as NodeJS.ErrnoException;
      err.code = "EPERM";
      throw err;
    });
    expect(probeLocalPidAlive(99999)).toBe(true);

    killSpy.mockImplementation(() => {
      const err = new Error("no such process") as NodeJS.ErrnoException;
      err.code = "ESRCH";
      throw err;
    });
    expect(probeLocalPidAlive(99999)).toBe(false);

    // Foreign host_id is never probed locally (returns alive/unknown).
    expect(probeLocalPidAlive(99999, undefined, "remote-ssh-host-xyz")).toBe(true);
  });

  it("terminateProcessTree uses taskkill on win32 and process-group -pid on POSIX", () => {
    const winRes = terminateProcessTree(4321, {
      platform: "win32",
      runTaskkill: () => ({ status: 0 }),
    });
    expect(winRes).toEqual({ ok: true, alreadyGone: false, method: "taskkill" });

    const signals: Array<[number, unknown]> = [];
    const posixRes = terminateProcessTree(4321, {
      platform: "linux",
      kill: (p, sig) => {
        signals.push([p, sig]);
      },
    });
    expect(posixRes.ok).toBe(true);
    expect(posixRes.method).toBe("process-group");
    expect(signals[0]).toEqual([-4321, "SIGTERM"]);

    const epermRes = terminateProcessTree(4321, {
      platform: "linux",
      kill: () => {
        const err = new Error("eperm") as NodeJS.ErrnoException;
        err.code = "EPERM";
        throw err;
      },
    });
    expect(epermRes.ok).toBe(false);
    expect(epermRes.errorCode).toBe("EPERM");
  });
});

describe("W3.02 Watchdog Sleep Guard & Local PID Crash Detection", () => {
  it("skips reaping and PID death on >3x interval jump (sleep/hibernate grace cycle)", async () => {
    const { root, store } = await makeTempWorkspace();
    const localHost = getLocalHostId();

    store.run(
      `INSERT INTO swarm_members (name, swarm_id, role, state, task_code, task_urn, pid, last_active_at)
       VALUES ('w-local', 'default', 'worker', 'working', 'T01', 'urn:t:1', 55555, '2026-12-06T00:00:00.000Z'),
              ('w-remote', 'default', 'worker', 'working', 'T02', 'urn:t:2', 66666, '2026-12-06T00:00:00.000Z');`,
    );
    recordSwarmProcessIdentity(store, "w-local", {
      pid: 55555,
      processStartTime: "2026-12-06T00:00:00.000Z",
      hostId: localHost,
    });
    recordSwarmProcessIdentity(store, "w-remote", {
      pid: 66666,
      processStartTime: "2026-12-06T00:00:00.000Z",
      hostId: "remote-devcontainer-99",
    });
    store.run(
      `INSERT INTO leases (lease_id, task_urn, agent_runtime, session_id, expires_at, released)
       VALUES ('L1', 'urn:t:1', 'w-local', 'w-local', '2026-12-06T05:00:00.000Z', 0);`,
    );

    const events: PlanLifecycleEvent[] = [];
    const pushes: MeshPushEvent[] = [];
    const t0 = Date.parse("2026-12-06T00:00:00.000Z");

    // 10 minutes later with 60s interval -> > 3x interval => sleepGrace!
    const graceTick = await runWatchdogTick(
      store,
      root,
      DEFAULT_WORKSPACE_POLICY,
      "2026-12-06T00:10:00.000Z",
      {
        lastTickMs: t0,
        intervalMs: 60_000,
        telemetrySink: (ev) => events.push(ev),
        dispatchPush: (ev) => {
          pushes.push(ev);
        },
        probePidAlive: () => false,
        localHostId: localHost,
      },
    );

    expect(graceTick.ok).toBe(true);
    expect(graceTick.sleepGrace).toBe(true);
    expect(graceTick.crashedMembers).toEqual([]);
    expect(graceTick.reapedLeases).toBe(0);
    expect(events.length).toBe(0);

    // Next tick 60s later (normal interval) -> local dead PID marked errored, remote skipped!
    const normalTick = await runWatchdogTick(
      store,
      root,
      DEFAULT_WORKSPACE_POLICY,
      "2026-12-06T00:11:00.000Z",
      {
        lastTickMs: Date.parse("2026-12-06T00:10:00.000Z"),
        intervalMs: 60_000,
        telemetrySink: (ev) => events.push(ev),
        dispatchPush: (ev) => {
          pushes.push(ev);
        },
        probePidAlive: () => false,
        localHostId: localHost,
      },
    );

    expect(normalTick.sleepGrace).toBe(false);
    expect(normalTick.crashedMembers).toEqual(["w-local"]);
    expect(normalTick.reapedLeases).toBe(1);

    const localRow = store.get("SELECT state, crash_reason FROM swarm_members WHERE name = 'w-local';") as {
      state: string;
      crash_reason: string;
    };
    expect(localRow).toEqual({ state: "errored", crash_reason: "process_dead" });

    const remoteRow = store.get("SELECT state FROM swarm_members WHERE name = 'w-remote';") as {
      state: string;
    };
    expect(remoteRow.state).toBe("working");

    const leaseRow = store.get("SELECT released, reap_reason FROM leases WHERE lease_id = 'L1';") as {
      released: number;
      reap_reason: string;
    };
    expect(leaseRow).toEqual({ released: 2, reap_reason: "process_dead" });
    expect(events.some((e) => e.name === "agent.crashed")).toBe(true);
    expect(pushes.some((p) => p.kind === "agent_crashed")).toBe(true);

    store.close();
  });
});

describe("W3.02 Alerting Sink (Cooldown, Quiet Hours, Redaction, Webhook Fallback)", () => {
  it("enforces per-entity cooldown, quiet hours, secret redaction, and webhook fallback on failure", async () => {
    let now = Date.parse("2026-12-06T12:00:00.000Z"); // 12:00 UTC
    const deliveredPrimary: string[] = [];
    const webhookBodies: Array<Record<string, unknown>> = [];

    const failingWhatsApp = async (_ev: PlanLifecycleEvent, msg: string) => {
      deliveredPrimary.push(msg);
      throw new Error("Baileys socket disconnected");
    };

    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      webhookBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const sink = createAlertingSink(nullTelemetrySink, failingWhatsApp, {
      entityCooldownMs: 300_000,
      quietHoursStart: 22,
      quietHoursEnd: 7,
      useUtcQuietHours: true,
      fallbackWebhookUrl: "http://127.0.0.1:9999/alert",
      fetchImpl: mockFetch,
      nowMs: () => now,
    });

    // 1st alert for T01 with secret in reason -> sent, redacted, falls back to webhook on Baileys error
    emitLifecycleEvent(sink, "task.blocked", "plan-1", {
      taskCode: "T01",
      reason: "failed with Bearer secret_tok_123 and sk-live-9876543210",
    });
    // 2nd alert for T01 within 5m cooldown -> deduped/suppressed
    now += 60_000;
    emitLifecycleEvent(sink, "task.blocked", "plan-1", {
      taskCode: "T01",
      reason: "duplicate alert",
    });

    // Advance into quiet hours (23:00 UTC) -> suppressed even for new entity T02
    now = Date.parse("2026-12-06T23:00:00.000Z");
    emitLifecycleEvent(sink, "task.blocked", "plan-1", {
      taskCode: "T02",
      reason: "quiet hours alert",
    });

    await new Promise((r) => setTimeout(r, 20));

    expect(deliveredPrimary.length).toBe(1);
    expect(deliveredPrimary[0]).not.toContain("secret_tok_123");
    expect(deliveredPrimary[0]).not.toContain("sk-live-9876543210");
    expect(webhookBodies.length).toBe(1);
    expect(String(webhookBodies[0]?.message)).not.toContain("sk-live-9876543210");
  });
});

describe("W3.02 Swarm Stall Monitor Cooldown & MeshPush Bridge", () => {
  it("detects wedged working + waiting members and respects last_stall_notified_at cooldown", async () => {
    const { root, store } = await makeTempWorkspace();
    const pushes: MeshPushEvent[] = [];

    store.run(
      `INSERT INTO swarm_members (name, swarm_id, role, state, task_code, task_urn, last_active_at, meta_json)
       VALUES ('w-work', 'default', 'worker', 'working', 'T10', 'urn:t:10', '2026-12-06T00:00:00.000Z', '{}'),
              ('w-wait', 'default', 'worker', 'waiting', 'T11', 'urn:t:11', '2026-12-06T00:00:00.000Z', '{}');`,
    );
    store.run(
      `INSERT INTO leases (lease_id, task_urn, agent_runtime, session_id, expires_at, released)
       VALUES ('L11', 'urn:t:11', 'w-wait', 'w-wait', '2026-12-06T05:00:00.000Z', 0);`,
    );

    const now1 = Date.parse("2026-12-06T00:30:00.000Z");
    const first = monitorSwarmStalls(
      store,
      root,
      { stallMinutes: 15 },
      {
        nowMs: now1,
        cooldownMinutes: 15,
        dispatchPush: (ev) => {
          pushes.push(ev);
        },
      },
    );
    expect([...first.stalled].sort()).toEqual(["w-wait", "w-work"]);
    expect(first.notifiedSeqs.length).toBe(2);
    expect(pushes.filter((p) => p.kind === "stall").length).toBe(2);

    // 5 minutes later -> still stalled, but within 15m cooldown so zero new notifications!
    const second = monitorSwarmStalls(
      store,
      root,
      { stallMinutes: 15 },
      {
        nowMs: now1 + 5 * 60_000,
        cooldownMinutes: 15,
        dispatchPush: (ev) => {
          pushes.push(ev);
        },
      },
    );
    expect([...second.stalled].sort()).toEqual(["w-wait", "w-work"]);
    expect(second.notifiedSeqs.length).toBe(0);

    // Mention push bridge check
    postSwarmMessage(
      store,
      root,
      { agent: "coordinator", text: "@w-work check status" },
      {
        dispatchPush: (ev) => {
          pushes.push(ev);
        },
      },
    );
    expect(pushes.some((p) => p.kind === "mention" && p.targets?.includes("w-work"))).toBe(true);

    store.close();
  });
});
