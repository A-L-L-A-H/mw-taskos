import { describe, expect, it } from "vitest";
import { diffSnapshot } from "../ui/src/lib/snapshotDiff.js";
import type { ObservatorySnapshot, ObservatoryTaskRow } from "../ui/src/types.js";

function task(overrides: Partial<ObservatoryTaskRow> = {}): ObservatoryTaskRow {
  return {
    code: "W1-01",
    urn: "urn:mw:work:plan:W1/W1-01",
    planId: "demo",
    waveId: "W1",
    title: "demo task",
    status: "ready",
    tier: "fast",
    risk: "R1",
    attempts: 0,
    ownerFiles: ["ui/src/lib/motion.ts"],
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
    ...overrides,
  };
}

function snapshot(overrides: Partial<ObservatorySnapshot> = {}): ObservatorySnapshot {
  const base = {
    generatedAt: "2026-11-30T06:00:00.000Z",
    repoRoot: "Z:/repo/demo",
    plans: [
      {
        planId: "demo",
        title: "Demo",
        total: 1,
        done: 0,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: ["W1-01"],
        waves: [{ id: "W1", title: "Wave 1", done: 0, total: 1 }],
        tasks: [task()],
      },
    ],
    health: {
      readyTasks: 1,
      blockedTasks: 0,
      activeLeases: 0,
      staleLeases: 0,
      dirtyRepositories: 0,
      offlineServices: 0,
      proofCount: 0,
    },
    nextAction: { kind: "claim", label: "Claim", reason: "ready" },
    artifacts: [],
    timeline: [],
    leases: [],
    heartbeats: [],
    proofs: [],
    episodes: [],
    services: [],
    detectedAgents: [],
    agentEcosystem: [],
    swarm: { session: null, members: [], messages: [], threads: [], head: 0, stalledMembers: [] },
    repos: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
  } as unknown as ObservatorySnapshot;

  return { ...base, ...overrides } as ObservatorySnapshot;
}

describe("diffSnapshot", () => {
  it("reports nothing for two equal snapshots", () => {
    const diff = diffSnapshot(snapshot(), snapshot());
    expect(diff.isEmpty).toBe(true);
    expect(diff.changedTaskCodes.size).toBe(0);
    expect(diff.addedTaskCodes.size).toBe(0);
  });

  it("marks a task whose status moved from ready to done", () => {
    const next = snapshot({
      plans: [
        {
          ...snapshot().plans[0],
          tasks: [task({ status: "done", ready: false, deliveryStage: "verified_dev" })],
        },
      ],
    });
    const diff = diffSnapshot(snapshot(), next);
    expect(diff.changedTaskCodes.has("W1-01")).toBe(true);
    expect(diff.changedLeaseUrns.size).toBe(0);
    expect(diff.isEmpty).toBe(false);
  });

  it("treats every task as added when there is no previous snapshot", () => {
    const diff = diffSnapshot(null, snapshot());
    expect(diff.addedTaskCodes.has("W1-01")).toBe(true);
    expect(diff.changedTaskCodes.size).toBe(0);
  });

  it("marks a newly sealed proof by plan and task", () => {
    const next = snapshot({
      proofs: [
        {
          task_code: "W1-01",
          plan_id: "demo",
          envelope_sha256: "abc123",
          recorded_at: "2026-11-30T06:01:00.000Z",
        },
      ],
    });
    const diff = diffSnapshot(snapshot(), next);
    expect(diff.changedProofIds.has("demo:W1-01")).toBe(true);
  });
});
