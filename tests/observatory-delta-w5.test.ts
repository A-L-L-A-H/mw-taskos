import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer, type ObservatoryServerHandle } from "../src/server/observatory-server.js";
import {
  buildAgentDelta,
  buildAllDeltas,
  buildEscalationDelta,
  buildLeaseDelta,
  buildSwarmDelta,
  extractEscalations,
} from "../src/server/observatory-delta.js";
import type { ObservatorySnapshot } from "../src/server/discovery-types.js";

function baseSnapshot(overrides: Partial<ObservatorySnapshot> = {}): ObservatorySnapshot {
  return {
    generatedAt: "2026-12-06T22:00:00.000Z",
    repoRoot: "/repo",
    plans: [
      {
        planId: "p1",
        title: "Plan 1",
        total: 1,
        done: 0,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: ["T01"],
        waves: [{ id: "W0", title: "Wave 0", done: 0, total: 1 }],
        tasks: [
          {
            code: "T01",
            urn: "urn:mw:work:o/r:p1:W0/T01",
            planId: "p1",
            waveId: "W0",
            title: "Task 1",
            status: "ready",
            tier: "fast",
            risk: "R1",
            attempts: 0,
            ownerFiles: ["src/a.ts"],
            dependsOn: [],
            ready: true,
            kind: "task",
            deliveryStage: "local",
            ownerGlobs: [],
            invariants: [],
            doNot: [],
            verifyCommands: [],
            acceptanceCriteria: [],
            depth: 0,
            onCriticalPath: false,
          },
        ],
      },
    ],
    health: {
      readyTasks: 1,
      blockedTasks: 0,
      inProgressTasks: 0,
      activeLeases: 0,
      staleLeases: 0,
      dirtyRepositories: 0,
      offlineServices: 0,
      proofCount: 0,
    },
    nextAction: { kind: "claim", label: "Claim T01", reason: "Ready" },
    artifacts: [],
    timeline: [],
    leases: [],
    heartbeats: [],
    proofs: [],
    episodes: [],
    services: [],
    detectedAgents: [],
    agentEcosystem: [],
    agentSessions: [],
    swarm: {
      session: null,
      members: [],
      messages: [],
      threads: [],
      head: 0,
      stalledMembers: [],
    },
    repos: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
    ...overrides,
  };
}

describe("W5.01 Observatory Server Deltas", () => {
  const tempDirs: string[] = [];
  const handles: ObservatoryServerHandle[] = [];
  const stores: BrainStorageDriver[] = [];

  afterEach(async () => {
    for (const handle of handles.splice(0)) {
      await handle.close();
    }
    for (const store of stores.splice(0)) {
      store.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null/empty deltas when previous is null or snapshots are identical", () => {
    const snap = baseSnapshot();
    expect(buildAllDeltas(null, snap)).toEqual([]);
    expect(buildAgentDelta(snap, snap)).toBeNull();
    expect(buildSwarmDelta(snap, snap)).toBeNull();
    expect(buildLeaseDelta(snap, snap)).toBeNull();
    expect(buildEscalationDelta(snap, snap)).toBeNull();
    expect(buildAllDeltas(snap, snap)).toEqual([]);
  });

  it("computes agent.delta for session upserts, removals, and ecosystem changes", () => {
    const prev = baseSnapshot({
      agentSessions: [
        {
          id: "s1",
          agentId: "claude",
          agentName: "Claude",
          category: "cli",
          sessionId: "sess-1",
          status: "working",
          source: "heartbeat",
          lastSeenAt: "2026-12-06T22:00:00.000Z",
        },
      ],
    });
    const next = baseSnapshot({
      generatedAt: "2026-12-06T22:00:05.000Z",
      agentSessions: [
        {
          id: "s2",
          agentId: "codex",
          agentName: "Codex",
          category: "cli",
          sessionId: "sess-2",
          status: "active",
          source: "heartbeat",
          lastSeenAt: "2026-12-06T22:00:05.000Z",
        },
      ],
      detectedAgents: [{ id: "codex", name: "Codex", processCount: 1 }],
    });

    const delta = buildAgentDelta(prev, next);
    expect(delta).not.toBeNull();
    expect(delta?.event).toBe("agent.delta");
    expect(delta?.upsertedSessions.map((s) => s.id)).toEqual(["s2"]);
    expect(delta?.removedSessionIds).toEqual(["s1"]);
    expect(delta?.detectedAgents).toEqual([{ id: "codex", name: "Codex", processCount: 1 }]);
  });

  it("computes swarm.delta for member updates, removals, new messages, and stalls", () => {
    const prev = baseSnapshot({
      swarm: {
        session: null,
        members: [
          {
            name: "w1",
            swarm_id: "default",
            role: "worker",
            runtime: "codex",
            model: "tier:fast",
            model_tier: "fast",
            state: "working",
            workspace_mode: "inherit",
            workspace_path: "/repo",
            task_code: "T01",
            task_urn: "urn:mw:work:o/r:p1:W0/T01",
            pid: null,
            last_read_seq: 0,
            last_post_seq: 0,
            last_active_at: "2026-12-06T22:00:00.000Z",
            meta_json: "{}",
          },
        ],
        messages: [],
        threads: [],
        head: 0,
        stalledMembers: [],
      },
    });
    const next = baseSnapshot({
      generatedAt: "2026-12-06T22:00:05.000Z",
      swarm: {
        session: null,
        members: [
          {
            ...prev.swarm.members[0]!,
            state: "waiting",
            model_tier: "standard",
            last_active_at: "2026-12-06T22:00:05.000Z",
          },
        ],
        messages: [
          {
            seq: 1,
            swarm_id: "default",
            agent: "coordinator",
            kind: "system",
            text: "@w1 escalated",
            mentions_json: '["w1"]',
            task_code: "T01",
            created_at: "2026-12-06T22:00:05.000Z",
          },
        ],
        threads: [],
        head: 1,
        stalledMembers: ["w1"],
      },
    });

    const delta = buildSwarmDelta(prev, next);
    expect(delta).not.toBeNull();
    expect(delta?.event).toBe("swarm.delta");
    expect(delta?.upsertedMembers).toHaveLength(1);
    expect(delta?.upsertedMembers[0]?.model_tier).toBe("standard");
    expect(delta?.newMessages).toHaveLength(1);
    expect(delta?.head).toBe(1);
    expect(delta?.stalledMembers).toEqual(["w1"]);
  });

  it("computes lease.delta and escalation.delta accurately", () => {
    const prev = baseSnapshot();
    const next = baseSnapshot({
      generatedAt: "2026-12-06T22:00:05.000Z",
      leases: [
        {
          taskUrn: "urn:mw:work:o/r:p1:W0/T01",
          agentRuntime: "codex",
          sessionId: "sess-1",
          modelTier: "fast",
          acquiredAt: "2026-12-06T22:00:01.000Z",
          expiresAt: "2026-12-06T22:10:01.000Z",
          renewedAt: "2026-12-06T22:00:01.000Z",
        },
      ],
      health: {
        ...prev.health,
        activeLeases: 1,
        staleLeases: 0,
      },
      swarm: {
        session: null,
        members: [
          {
            name: "w1",
            swarm_id: "default",
            role: "worker",
            runtime: "codex",
            model: "human",
            model_tier: "human",
            state: "waiting",
            workspace_mode: "inherit",
            workspace_path: "/repo",
            task_code: "T01",
            task_urn: "urn:mw:work:o/r:p1:W0/T01",
            pid: null,
            last_read_seq: 1,
            last_post_seq: 0,
            last_active_at: "2026-12-06T22:00:05.000Z",
            meta_json: JSON.stringify({ escalatedToHuman: true, escalationReason: "verify_failed" }),
          },
        ],
        messages: [
          {
            seq: 2,
            swarm_id: "default",
            agent: "coordinator",
            kind: "system",
            text: "@w1 [escalation] blocked to human (deep->human): verify_failed",
            mentions_json: '["w1"]',
            task_code: "T01",
            created_at: "2026-12-06T22:00:05.000Z",
          },
        ],
        threads: [],
        head: 2,
        stalledMembers: ["w1"],
      },
    });

    const leaseDelta = buildLeaseDelta(prev, next);
    expect(leaseDelta?.event).toBe("lease.delta");
    expect(leaseDelta?.upserted).toHaveLength(1);
    expect(leaseDelta?.activeLeases).toBe(1);

    const escalations = extractEscalations(next);
    expect(escalations.some((e) => e.kind === "member_blocked" && e.severity === "critical")).toBe(true);
    expect(escalations.some((e) => e.kind === "member_stalled")).toBe(true);

    const escDelta = buildEscalationDelta(prev, next);
    expect(escDelta?.event).toBe("escalation.delta");
    expect(escDelta?.added.length).toBeGreaterThanOrEqual(2);
    expect(escDelta?.activeCount).toBe(escalations.length);

    const all = buildAllDeltas(prev, next);
    expect(all.map((f) => f.event)).toEqual(["swarm.delta", "lease.delta", "escalation.delta"]);
  });

  it("emits SSE delta frames on /api/stream (local & federated) and protects POST /api/orm/sync", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taskos-w5-sse-"));
    tempDirs.push(dir);
    execSync("git init --initial-branch=main", { cwd: dir, stdio: "ignore" });
    const planDir = join(dir, ".plan", "w5-plan");
    mkdirSync(join(planDir, "waves"), { recursive: true });
    writeFileSync(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "w5-plan",
        title: "W5 Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/w5-plan/ADR-001.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "w5-plan", orm_project_code: "w5-plan" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/w5-plan/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8",
    );
    writeFileSync(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "w5-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:w5-plan:W0/T01",
            code: "T01",
            kind: "task",
            title: "W5 delta task",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
            projections: { taskos_code: "T01" },
          },
        ],
      }),
      "utf8",
    );

    const store = await openBrainStore({ dbPath: join(dir, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
    stores.push(store);

    const srv = await startObservatoryServer({
      repoRoot: dir,
      store,
      port: 0,
      enableCloudScheduler: false,
      registry: {
        schemaVersion: "1.0.0",
        updatedAt: "2026-12-06T22:00:00.000Z",
        entries: [
          {
            path: dir,
            name: "w5-plan",
            kind: "plan-hub",
            planIds: ["w5-plan"],
            gitRepoCount: 1,
            score: 1,
            lastSeenAt: "2026-12-06T22:00:00.000Z",
          },
        ],
      },
    });
    handles.push(srv);

    // 1. Auth token check on POST /api/orm/sync
    const unauthOrm = await fetch(`${srv.url}/api/orm/sync`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "check", planId: "w5-plan" }),
    });
    expect(unauthOrm.status).toBe(401);

    const authOrm = await fetch(`${srv.url}/api/orm/sync`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": srv.observatoryToken,
      },
      body: JSON.stringify({ mode: "check", planId: "w5-plan" }),
    });
    expect(authOrm.status).toBe(200);
    const ormJson = (await authOrm.json()) as { ok: boolean; mode: string; planId: string };
    expect(ormJson.ok).toBe(true);
    expect(ormJson.mode).toBe("check");
    expect(ormJson.planId).toBe("w5-plan");

    // 2. Connect local + federated SSE clients and wait for initial snapshots
    const controller = new AbortController();
    const localRes = await fetch(`${srv.url}/api/stream`, { signal: controller.signal });
    const fedRes = await fetch(`${srv.url}/api/stream?federated=1`, { signal: controller.signal });
    expect(localRes.status).toBe(200);
    expect(fedRes.status).toBe(200);

    const localReader = localRes.body!.getReader();
    const fedReader = fedRes.body!.getReader();
    const decoder = new TextDecoder();

    const readUntil = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      needle: string,
      acc = "",
    ): Promise<string> => {
      let buffer = acc;
      const deadline = Date.now() + 8000;
      while (!buffer.includes(needle) && Date.now() < deadline) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<Awaited<ReturnType<typeof reader.read>>>((resolve) =>
            setTimeout(() => resolve({ done: true, value: undefined }), 1000),
          ),
        ]);
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    };

    const localInit = await readUntil(localReader, "event: snapshot");
    const fedInit = await readUntil(fedReader, "event: snapshot");
    expect(localInit).toContain("event: snapshot");
    expect(fedInit).toContain("event: snapshot");

    // Trigger initial baseline broadcast so lastLocalSnapshot / lastFederatedByKey are primed
    await srv.broadcast();

    // Mutate swarm + lease + escalation + heartbeat
    const addRes = await fetch(`${srv.url}/api/swarm/add`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": srv.observatoryToken,
      },
      body: JSON.stringify({
        name: "w5-worker",
        planId: "w5-plan",
        taskCode: "T01",
        runtime: "codex",
        spawn: false,
      }),
    });
    expect(addRes.status).toBe(200);

    const escRes = await fetch(`${srv.url}/api/swarm/escalate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": srv.observatoryToken,
      },
      body: JSON.stringify({
        memberName: "w5-worker",
        targetTier: "human",
        reason: "needs_review",
      }),
    });
    expect(escRes.status).toBe(200);

    const localEvents = await readUntil(localReader, "event: escalation.delta", localInit);
    const fedEvents = await readUntil(fedReader, "event: swarm.delta", fedInit);

    expect(localEvents).toContain("event: swarm.delta");
    expect(localEvents).toContain("event: lease.delta");
    expect(localEvents).toContain("event: escalation.delta");
    expect(fedEvents).toContain("event: swarm.delta");

    controller.abort();
  }, 180_000);
});
