import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../src/core/dag.js";
import type { PlanTaskIR } from "../src/core/types.js";
import {
  claimTaskLease,
  ensureLeaseSoftReapColumns,
  listActiveLeases,
  listStaleAndReapedLeases,
  reapExpiredLeases,
} from "../src/runner/lease-manager.js";
import { runAutopilotCycle } from "../src/runner/autopilot.js";
import {
  listLatestHeartbeatsPerSession,
  listRecentHeartbeats,
  recordAgentHeartbeat,
  type HeartbeatRecord,
} from "../src/cli-ops.js";
import {
  BUILTIN_AGENT_ADAPTERS,
  collectAgentTelemetry,
  correlateHeartbeatAndLeaseSessions,
  type AgentEcosystemEntry,
} from "../src/swarm/agent-ecosystem.js";
import {
  DEFAULT_HEARTBEAT_OFFLINE_MS,
  DEFAULT_HEARTBEAT_STALE_MS,
} from "../src/swarm/agent-telemetry.js";
import { collectObservatorySnapshot } from "../src/server/discovery-snapshot.js";

function makeTask(overrides: Partial<PlanTaskIR> & { code: string; urn: string }): PlanTaskIR {
  return {
    urn: overrides.urn,
    code: overrides.code,
    kind: "task",
    title: overrides.title ?? `Task ${overrides.code}`,
    lifecycle: {
      status: "todo",
      delivery_stage: "local",
      model_tier: "fast",
      attempts: 0,
      ...overrides.lifecycle,
    },
    governance: {
      owner_files: [`src/${overrides.code.toLowerCase()}.ts`],
      ...overrides.governance,
    },
    graph: {
      depends_on: [],
      ...overrides.graph,
    },
    knowledge: { spec_files: [] },
    verification: {
      commands: [{ cmd: 'node -e "process.exit(0)"' }],
      acceptance_criteria: ["ok"],
    },
    projections: overrides.projections ?? {},
  };
}

async function seedPlanRepo(repoRoot: string): Promise<void> {
  const planDir = join(repoRoot, ".plan", "auto-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await writeFile(join(planDir, "ADR-001-auto.md"), "# ADR-001 Auto\n", "utf8");
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "auto-plan",
      title: "Autopilot Liveness Plan",
      repo: { org: "moonwitness", name: "auto", target_branch: "main" },
      adr_file: ".plan/auto-plan/ADR-001-auto.md",
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: "auto-plan", orm_project_code: "AUTO" },
      waves: [{ id: "W1", title: "Wave 1", wave_file: ".plan/auto-plan/waves/W1.json", depends_on: [] }],
      documents: [],
    }),
    "utf8",
  );
  await writeFile(
    join(planDir, "waves", "W1.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "auto-plan",
      wave_id: "W1",
      title: "Wave 1",
      tasks: [
        makeTask({
          code: "T01",
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
          governance: { owner_files: ["src/alpha.ts"] },
        }),
        makeTask({
          code: "T02",
          urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T02",
          governance: { owner_files: ["src/beta.ts"] },
        }),
      ],
    }),
    "utf8",
  );
}

describe("W1.05 P0 liveness fixes", () => {
  let root = "";
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-liveness-w1-"));
    await seedPlanRepo(root);
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
    await reindexBrainFromRepo(store, root);
  });

  afterEach(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });

  it("blocks leased tasks by both URN and code (including normalized identifiers) in selectDisjointFrontier and autopilot", async () => {
    const tasks = [
      makeTask({ code: "T01", urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01" }),
      makeTask({ code: "T02", urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T02" }),
      makeTask({ code: "M0_03", urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/M0_03" }),
    ];
    const dag = buildWorkGraphDag(tasks);

    // Blocked by exact URN (and URN with #acId fragment)
    const byUrn = selectDisjointFrontier(dag, 3, {
      activeLeases: new Set(["urn:mw:work:moonwitness/auto:auto-plan:W1/T01#AC1"]),
    });
    expect(byUrn.map((n) => n.code)).toEqual(["M0_03", "T02"]);

    // Blocked by code and dotted ORM code normalization (M0.03 -> M0_03)
    const byCode = selectDisjointFrontier(dag, 3, {
      activeLeases: new Set(["T02", "M0.03"]),
    });
    expect(byCode.map((n) => n.code)).toEqual(["T01"]);

    // End-to-end autopilot: lease T01 by full URN + lease T02 on a DIFFERENT plan -> T01 excluded, T02 NOT falsely blocked
    await claimTaskLease(store, {
      taskUrn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
      agentRuntime: "claude",
      sessionId: "sess-t01",
      ttlSec: 900,
      repoRoot: root,
    });
    await claimTaskLease(store, {
      taskUrn: "urn:mw:work:moonwitness/other:other-plan:W1/T02",
      agentRuntime: "codex",
      sessionId: "sess-other-t02",
      ttlSec: 900,
      repoRoot: root,
    });

    const cycle = await runAutopilotCycle(store, root, {
      planId: "auto-plan",
      maxParallel: 4,
      dryRun: true,
    });
    expect(cycle.dispatched.map((d) => d.taskCode)).toEqual(["T02"]);
  });

  it("soft-reaps expired leases (released=2), records episodic failure memory with owner_files, and counts staleLeases", async () => {
    ensureLeaseSoftReapColumns(store);
    const pastAcquire = new Date(Date.now() - 120_000).toISOString();
    const pastExpire = new Date(Date.now() - 60_000).toISOString();
    const taskUrn = "urn:mw:work:moonwitness/auto:auto-plan:W1/T01";

    store.transactionImmediate((tx) => {
      tx.run(
        `INSERT INTO leases (lease_id, task_urn, agent_runtime, session_id, model_tier, acquired_at, expires_at, renewed_at, released, baseline_dirty_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '[]');`,
        "lease-expired-1",
        taskUrn,
        "codex",
        "sess-expired-1",
        "standard",
        pastAcquire,
        pastExpire,
        pastAcquire,
      );
    });

    // Before reap: not-yet-reaped expired lease is counted in staleLeases and drives nextAction="recover"
    const preSnap = await collectObservatorySnapshot(store, root);
    expect(preSnap.health.activeLeases).toBe(0);
    expect(preSnap.health.staleLeases).toBe(1);
    expect(preSnap.nextAction.kind).toBe("recover");
    expect(preSnap.nextAction.label).toContain(taskUrn);

    // Reap expired lease -> soft-reap sets released=2, reaped_at, reap_reason='ttl_expired'
    const reapedCount = await reapExpiredLeases(store, undefined, root);
    expect(reapedCount).toBe(1);

    const row = store.get(
      "SELECT released, reaped_at, reap_reason FROM leases WHERE lease_id = ?;",
      "lease-expired-1",
    ) as { released: number; reaped_at: string; reap_reason: string } | undefined;
    expect(row).toBeDefined();
    expect(row?.released).toBe(2);
    expect(row?.reap_reason).toBe("ttl_expired");
    expect(row?.reaped_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Episodic failure memory recorded with preserved owner_files from nodes
    const ep = store.get(
      "SELECT kind, failure_pattern, owner_files, task_urn FROM episodic_memory WHERE task_urn = ? AND failure_pattern = 'ttl_expired';",
      taskUrn,
    ) as { kind: string; failure_pattern: string; owner_files: string; task_urn: string } | undefined;
    expect(ep).toBeDefined();
    expect(ep?.kind).toBe("failure");
    expect(ep?.failure_pattern).toBe("ttl_expired");
    expect(JSON.parse(ep?.owner_files ?? "[]")).toEqual(["src/alpha.ts"]);

    // After soft-reap: staleLeases still reflects the soft-reaped lease, while nextAction moves on from recover
    const postSnap = await collectObservatorySnapshot(store, root);
    expect(postSnap.health.staleLeases).toBe(1);
    expect(postSnap.nextAction.kind).not.toBe("recover");

    // Claiming after expiry soft-reaps any newly expired lease without deleting rows
    const active = await listActiveLeases(store);
    expect(active).toHaveLength(0);
    expect(listStaleAndReapedLeases(store)).toHaveLength(1);
  });

  it("uses MAX(recorded_at) GROUP BY (agent_runtime, session_id) so one chatty agent cannot starve others", async () => {
    const baseMs = Date.now() - 10_000;
    // Normalize non-Z offset timestamp to canonical UTC ISO-Z with milliseconds
    const quietHb = recordAgentHeartbeat(store, {
      agentRuntime: "codex",
      sessionId: "sess-quiet",
      taskUrn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T02",
      status: "working",
      nowIso: "2026-12-06T12:00:00+02:00",
    });
    expect(quietHb.recorded_at).toBe("2026-12-06T10:00:00.000Z");

    // Insert 30 newer heartbeats from a chatty agent session
    for (let i = 0; i < 30; i++) {
      recordAgentHeartbeat(store, {
        agentRuntime: "claude",
        sessionId: "sess-chatty",
        taskUrn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
        status: "working",
        note: `tick-${i}`,
        nowIso: new Date(baseMs + i * 100).toISOString(),
      });
    }

    // Naive recent-25 query is starved and misses sess-quiet
    const naiveRecent = listRecentHeartbeats(store, 25);
    expect(naiveRecent.some((h) => h.session_id === "sess-quiet")).toBe(false);

    // GROUP BY session query returns latest row per session without starvation
    const perSession = listLatestHeartbeatsPerSession(store, 25);
    expect(perSession).toHaveLength(2);
    const chatty = perSession.find((h) => h.session_id === "sess-chatty");
    const quiet = perSession.find((h) => h.session_id === "sess-quiet");
    expect(chatty?.note).toBe("tick-29");
    expect(quiet).toBeDefined();
    expect(quiet?.db_now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(typeof quiet?.age_ms).toBe("number");
  });

  it("transitions stale heartbeats from working -> waiting -> offline rather than reporting working forever", async () => {
    const nowIso = "2026-12-06T12:00:00.000Z";
    const nowMs = Date.parse(nowIso);
    const heartbeats: HeartbeatRecord[] = [
      {
        heartbeat_id: "hb-fresh",
        agent_runtime: "claude",
        session_id: "sess-fresh",
        task_urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T01",
        status: "working",
        note: "active",
        model_tier: "standard",
        recorded_at: new Date(nowMs - 30_000).toISOString(),
      },
      {
        heartbeat_id: "hb-stale",
        agent_runtime: "codex",
        session_id: "sess-stale",
        task_urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T02",
        status: "working",
        note: "paused",
        model_tier: "fast",
        recorded_at: new Date(nowMs - (DEFAULT_HEARTBEAT_STALE_MS + 60_000)).toISOString(),
      },
      {
        heartbeat_id: "hb-offline",
        agent_runtime: "gemini",
        session_id: "sess-offline",
        task_urn: "urn:mw:work:moonwitness/auto:auto-plan:W1/T03",
        status: "working",
        note: "crashed",
        model_tier: "deep",
        recorded_at: new Date(nowMs - (DEFAULT_HEARTBEAT_OFFLINE_MS + 60_000)).toISOString(),
      },
    ];

    const correlated = correlateHeartbeatAndLeaseSessions({
      heartbeats,
      leases: [],
      adapters: BUILTIN_AGENT_ADAPTERS,
      repoRoot: root,
      nowIso,
    });

    const bySession = new Map(correlated.map((s) => [s.sessionId, s]));
    expect(bySession.get("sess-fresh")?.status).toBe("working");
    expect(bySession.get("sess-stale")?.status).toBe("waiting");
    expect(bySession.get("sess-offline")?.status).toBe("offline");

    // Also verify DB-clock age_ms drives offline status in collectAgentTelemetry so ecosystem.running is false
    const ecosystem: AgentEcosystemEntry[] = [
      {
        id: "gemini",
        name: "Gemini CLI",
        category: "cli",
        installed: true,
        running: false,
        processCount: 0,
        skillSynced: false,
        steeringSynced: false,
        mcpConfigured: false,
        homePaths: [],
      },
    ];
    const telemetry = await collectAgentTelemetry({
      ecosystem,
      heartbeats: [
        {
          ...heartbeats[2]!,
          age_ms: DEFAULT_HEARTBEAT_OFFLINE_MS + 5_000,
        },
      ],
      leases: [],
      repoRoot: root,
      processSessions: [],
    });
    expect(telemetry.sessions[0]?.status).toBe("offline");
    expect(telemetry.ecosystem[0]?.running).toBe(false);
  });
});
