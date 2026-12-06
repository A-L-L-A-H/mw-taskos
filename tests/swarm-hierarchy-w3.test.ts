import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, hostname } from "node:os";
import { join } from "node:path";
import { NodeSqliteBrainStore } from "../src/brain/sqlite-store.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { DEFAULT_POLICY, resolvePolicy } from "../src/core/policy.js";
import {
  announceMesh,
  announceMeshPresence,
  listMeshPresence,
  readMeshPresence,
} from "../src/mesh/mesh-store.js";
import {
  getMagpieJobStatus,
  loadMagpieJobsFromDb,
  recordMagpieJobToDb,
  recoverInterruptedMagpieJobsOnBoot,
  resetMagpieJobsForTest,
  startMagpieJob,
  updateMagpieJobProgress,
} from "../src/swarm/magpie-jobs.js";
import { buildMagpieSessionId, runMagpieSubswarm } from "../src/swarm/magpie-subswarm.js";
import { toSwarmMember, type SwarmMemberRow } from "../src/swarm/types.js";
import type {
  AgentSessionTelemetry,
  AgentTelemetrySnapshot,
  ObservatoryHierarchyNode,
} from "../src/swarm/ecosystem-types.js";

describe("W3.01 schema upgrades, unified policy thresholds, persistent magpie_jobs & hierarchy registration", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "taskos-w3-hierarchy-"));
    resetMagpieJobsForTest();
  });

  afterEach(() => {
    resetMagpieJobsForTest();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("exposes unified observability and stall thresholds via DEFAULT_POLICY and resolvePolicy", () => {
    expect(DEFAULT_POLICY.heartbeatActiveSec).toBe(300);
    expect(DEFAULT_POLICY.heartbeatStallSec).toBe(900);
    expect(DEFAULT_POLICY.heartbeatOfflineSec).toBe(1800);
    expect(DEFAULT_POLICY.leaseTtlSec).toBe(900);
    expect(DEFAULT_POLICY.swarmStallSec).toBe(900);
    expect(DEFAULT_POLICY.meshStaleSec).toBe(1800);

    const repoRoot = join(tmpRoot, "repo");
    const homeDir = join(tmpRoot, "home");
    mkdirSync(join(repoRoot, ".plan"), { recursive: true });
    mkdirSync(join(homeDir, ".plan-taskos"), { recursive: true });
    writeFileSync(
      join(homeDir, ".plan-taskos", "policy.json"),
      JSON.stringify({ heartbeatActiveSec: 120, swarmStallSec: 600 }),
      "utf8",
    );
    writeFileSync(
      join(repoRoot, ".plan", "policy.json"),
      JSON.stringify({ heartbeatStallSec: 450, meshStaleSec: 1200 }),
      "utf8",
    );

    const resolved = resolvePolicy(repoRoot, { userHomeDir: homeDir });
    expect(resolved.heartbeatActiveSec).toBe(120);
    expect(resolved.heartbeatStallSec).toBe(450);
    expect(resolved.heartbeatOfflineSec).toBe(1800);
    expect(resolved.swarmStallSec).toBe(600);
    expect(resolved.meshStaleSec).toBe(1200);
    expect(resolved.leaseTtlSec).toBe(900);
  });

  it("idempotently migrates pre-W3 swarm_members and creates magpie_jobs without losing legacy rows", async () => {
    const dbPath = join(tmpRoot, "legacy-brain.sqlite");
    const store = new NodeSqliteBrainStore(dbPath);
    await store.ensureDb();
    try {
      // Simulate an older DB before W3 columns and magpie_jobs existed.
      store.exec(`
        CREATE TABLE swarm_members (
          name TEXT PRIMARY KEY,
          swarm_id TEXT NOT NULL DEFAULT 'default',
          role TEXT NOT NULL DEFAULT 'worker',
          runtime TEXT NOT NULL DEFAULT 'auto',
          model TEXT NOT NULL DEFAULT 'tier:standard',
          model_tier TEXT NOT NULL DEFAULT 'standard',
          state TEXT NOT NULL DEFAULT 'waiting',
          workspace_mode TEXT NOT NULL DEFAULT 'inherit',
          workspace_path TEXT NOT NULL DEFAULT '',
          task_code TEXT NOT NULL DEFAULT '',
          task_urn TEXT NOT NULL DEFAULT '',
          last_read_seq INTEGER NOT NULL DEFAULT 0,
          last_post_seq INTEGER NOT NULL DEFAULT 0,
          last_active_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
        );
        INSERT INTO swarm_members (name, swarm_id, role, state) VALUES ('legacy-worker', 'default', 'worker', 'waiting');
      `);

      // Run schema migration twice to guarantee idempotency.
      initializeBrainSchema(store);
      initializeBrainSchema(store);

      const cols = store.all<{ name: string }>(`PRAGMA table_info(swarm_members);`).map((c) => c.name);
      for (const expected of [
        "parent_member",
        "depth",
        "job_id",
        "pid",
        "process_start_time",
        "host_id",
        "last_heartbeat_at",
        "crash_reason",
        "meta_json",
      ]) {
        expect(cols).toContain(expected);
      }

      const legacy = store.get<SwarmMemberRow>(`SELECT * FROM swarm_members WHERE name = 'legacy-worker';`);
      expect(legacy).toBeDefined();
      expect(legacy!.depth).toBe(0);
      expect(legacy!.parent_member).toBe("");
      expect(legacy!.meta_json).toBe("{}");

      const camel = toSwarmMember(legacy!);
      expect(camel.name).toBe("legacy-worker");
      expect(camel.depth).toBe(0);

      const jobCols = store.all<{ name: string }>(`PRAGMA table_info(magpie_jobs);`).map((c) => c.name);
      expect(jobCols).toContain("job_id");
      expect(jobCols).toContain("parent_job_id");
      expect(jobCols).toContain("parent_session");
      expect(jobCols).toContain("tokens_in");
      expect(jobCols).toContain("tokens_out");
    } finally {
      store.close();
    }
  });

  it("persists magpie_jobs to SQLite and marks stale running rows as interrupted on boot recovery", async () => {
    const dbPath = join(tmpRoot, "jobs-brain.sqlite");
    const store = new NodeSqliteBrainStore(dbPath);
    await store.ensureDb();
    try {
      initializeBrainSchema(store);

      recordMagpieJobToDb(store, {
        job_id: "job-stale-1",
        parent_job_id: "job-root",
        parent_session: "coordinator",
        agent_name: "scout",
        depth: 1,
        status: "running",
        model: "gpt-test",
      });
      recordMagpieJobToDb(store, {
        job_id: "job-finished-1",
        agent_name: "janitor",
        depth: 1,
        status: "done",
        model: "gpt-test",
      });

      const updated = updateMagpieJobProgress(store, "job-stale-1", {
        turns: 3,
        tokens_in: 120,
        tokens_out: 45,
      });
      expect(updated).toBe(true);

      const recoveredCount = recoverInterruptedMagpieJobsOnBoot(store);
      expect(recoveredCount).toBe(1);

      const interrupted = loadMagpieJobsFromDb(store, { status: "interrupted" });
      expect(interrupted).toHaveLength(1);
      expect(interrupted[0]!.job_id).toBe("job-stale-1");
      expect(interrupted[0]!.turns).toBe(3);
      expect(interrupted[0]!.tokens_in).toBe(120);
      expect(interrupted[0]!.tokens_out).toBe(45);
      expect(interrupted[0]!.error_text).toContain("restarted");

      const done = loadMagpieJobsFromDb(store, { status: "done" });
      expect(done).toHaveLength(1);
      expect(done[0]!.job_id).toBe("job-finished-1");

      // Status lookup falls back to SQLite when job is not in memory.
      const dbStatus = getMagpieJobStatus("job-stale-1", 20, store);
      expect(dbStatus.status).toBe("interrupted");
      expect(dbStatus.label).toBe("scout");

      // Live startMagpieJob persists completion into SQLite too.
      const started = startMagpieJob({
        label: "live-job",
        store,
        parent_session: "coordinator",
        agent_name: "builder",
        depth: 1,
        model: "gpt-test",
        fn: async ({ log }) => {
          log("working");
          return { ok: true };
        },
      });
      await new Promise((r) => setTimeout(r, 40));
      const rows = loadMagpieJobsFromDb(store);
      const liveRow = rows.find((r) => r.job_id === started.job_id);
      expect(liveRow?.status).toBe("done");
      expect(liveRow?.agent_name).toBe("builder");
    } finally {
      store.close();
    }
  });

  it("registers parent->child hierarchy in swarm_members, magpie_jobs & mesh_presence during subswarm waves", async () => {
    const dbPath = join(tmpRoot, "subswarm-brain.sqlite");
    const meshPath = join(tmpRoot, "mesh.sqlite");
    const store = new NodeSqliteBrainStore(dbPath);
    await store.ensureDb();
    try {
      initializeBrainSchema(store);

      const sid = buildMagpieSessionId("coord-1", "worker-a", 1, "seed");
      expect(sid).toMatch(/^magpie:coord-1:worker-a:1:[0-9a-f]{8}$/);

      const result = await runMagpieSubswarm({
        cwd: tmpRoot,
        model: "mock-model",
        store,
        meshDbPath: meshPath,
        parentSession: "coord-1",
        parentDepth: 1,
        swarmId: "swarm-w3",
        agents: [
          { name: "alpha", task: "first wave" },
          { name: "beta", task: "second wave", depends_on: ["alpha"] },
        ],
        agentExecutor: async (opts) => ({
          name: opts.name ?? "unnamed",
          role: opts.role ?? "builder",
          text: `done:${opts.name}`,
          turns: 2,
          subagents_spawned: 0,
          modified_files: [],
          scope_violations: [],
          tokens_in: 50,
          tokens_out: 20,
          model: opts.model ?? "mock-model",
          effort: "medium",
        }),
      });

      expect(result.waves).toBe(2);
      expect(result.agent_count).toBe(2);

      const members = store.all<SwarmMemberRow>(
        `SELECT * FROM swarm_members WHERE swarm_id = 'swarm-w3' ORDER BY name ASC;`,
      );
      expect(members).toHaveLength(2);
      for (const m of members) {
        expect(m.name).toMatch(/^magpie:coord-1:(alpha|beta):2:[0-9a-f]{8}$/);
        expect(m.parent_member).toBe("coord-1");
        expect(m.depth).toBe(2);
        expect(m.pid).toBe(process.pid);
        expect(m.host_id).toBe(hostname());
        expect(m.process_start_time).not.toBe("");
        expect(m.last_heartbeat_at).not.toBe("");
        expect(m.job_id).toMatch(/^mjob-/);
        expect(m.state).toBe("stopped");
      }

      const jobs = loadMagpieJobsFromDb(store);
      expect(jobs).toHaveLength(2);
      expect(jobs.every((j) => j.status === "done" && j.turns === 2 && j.tokens_in === 50 && j.depth === 2)).toBe(true);

      const presence = await listMeshPresence({ includeOffline: true, meshDbPath: meshPath });
      expect(presence).toHaveLength(2);
      expect(presence.every((p) => p.parentSession === "coord-1" && p.depth === 2 && p.pid === process.pid)).toBe(true);
    } finally {
      store.close();
    }
  });

  it("persists mesh_presence hierarchy fields and flags alive/stale/offline liveness with includeOffline", async () => {
    const meshPath = join(tmpRoot, "legacy-mesh.sqlite");
    // Pre-seed a legacy mesh_presence table without W3 columns to verify migration.
    const rawMesh = new NodeSqliteBrainStore(meshPath);
    await rawMesh.ensureDb();
    rawMesh.exec(`
      CREATE TABLE mesh_presence (
        session_id   TEXT PRIMARY KEY,
        agent        TEXT NOT NULL,
        runtime      TEXT NOT NULL DEFAULT 'unknown',
        repo_root    TEXT NOT NULL,
        repo_name    TEXT NOT NULL,
        branch       TEXT NOT NULL DEFAULT '',
        status       TEXT NOT NULL DEFAULT 'working',
        active_files TEXT NOT NULL DEFAULT '[]',
        task_urn     TEXT NOT NULL DEFAULT '',
        last_seen_at TEXT NOT NULL
      );
    `);
    rawMesh.close();

    const nowMs = Date.parse("2026-12-06T20:00:00.000Z");
    const aliveIso = new Date(nowMs - 60_000).toISOString();
    const staleIso = new Date(nowMs - 1_200_000).toISOString(); // 20 min > 900s ttlSec
    const offlineIso = new Date(nowMs - 30_000).toISOString();

    await announceMesh(
      {
        sessionId: "sess-alive",
        agent: "antigravity",
        repoRoot: tmpRoot,
        status: "working",
        pid: 1111,
        processStartTime: aliveIso,
        hostId: "host-a",
        parentSession: "root-session",
        depth: 1,
        ttlSec: 900,
        nowIso: aliveIso,
      },
      meshPath,
    );

    await announceMeshPresence(
      {
        sessionId: "sess-stale",
        agent: "magpie",
        repoRoot: tmpRoot,
        status: "working",
        pid: 2222,
        hostId: "host-a",
        parentSession: "sess-alive",
        depth: 2,
        ttlSec: 900,
        nowIso: staleIso,
      },
      meshPath,
    );

    await announceMeshPresence(
      {
        sessionId: "sess-offline",
        agent: "claude",
        repoRoot: tmpRoot,
        status: "offline",
        pid: 3333,
        hostId: "host-a",
        parentSession: "root-session",
        depth: 1,
        ttlSec: 900,
        nowIso: offlineIso,
      },
      meshPath,
    );

    const single = await readMeshPresence("sess-alive", {
      nowIso: new Date(nowMs).toISOString(),
      meshDbPath: meshPath,
    });
    expect(single).not.toBeNull();
    expect(single!.pid).toBe(1111);
    expect(single!.hostId).toBe("host-a");
    expect(single!.parentSession).toBe("root-session");
    expect(single!.depth).toBe(1);
    expect(single!.ttlSec).toBe(900);
    expect(single!.liveness).toBe("alive");

    const activeOnly = await listMeshPresence({
      includeOffline: false,
      staleMinutes: 15,
      nowIso: new Date(nowMs).toISOString(),
      meshDbPath: meshPath,
    });
    expect(activeOnly.map((e) => e.sessionId)).toEqual(["sess-alive"]);

    const allWithFlags = await listMeshPresence({
      includeOffline: true,
      nowIso: new Date(nowMs).toISOString(),
      meshDbPath: meshPath,
    });
    const byId = new Map(allWithFlags.map((e) => [e.sessionId, e]));
    expect(byId.get("sess-alive")?.liveness).toBe("alive");
    expect(byId.get("sess-stale")?.liveness).toBe("stale");
    expect(byId.get("sess-offline")?.liveness).toBe("offline");

    // Verify shared ecosystem telemetry types compile cleanly with all required W3 fields.
    const sessionTelem: AgentSessionTelemetry = {
      id: "t1",
      agentId: "magpie",
      agentName: "Magpie",
      category: "cli",
      sessionId: "sess-alive",
      status: "working",
      source: "heartbeat",
      lastSeenAt: aliveIso,
      parentMember: "root-session",
      parentSessionId: "root-session",
      depth: 1,
      jobId: "job-1",
      pid: 1111,
      processStartTime: aliveIso,
      hostId: "host-a",
      lastHeartbeatAt: aliveIso,
      crashReason: "",
      liveness: "stalled",
    };
    const snap: AgentTelemetrySnapshot = {
      sessionId: sessionTelem.sessionId,
      agentId: sessionTelem.agentId,
      agentName: sessionTelem.agentName,
      liveness: "errored",
      parentMember: "root-session",
      parentSessionId: "root-session",
      depth: 1,
      jobId: "job-1",
      pid: 1111,
      processStartTime: aliveIso,
      hostId: "host-a",
      lastHeartbeatAt: aliveIso,
      crashReason: "exit 1",
      lastSeenAt: aliveIso,
    };
    const node: ObservatoryHierarchyNode = { ...snap, children: [] };
    expect(node.children).toHaveLength(0);
  });
});
