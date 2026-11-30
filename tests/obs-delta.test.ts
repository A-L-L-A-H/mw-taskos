import { describe, expect, it } from "vitest";
import { buildDelta } from "../src/server/observatory-delta.js";
import type { ObservatorySnapshot } from "../src/server/discovery-types.js";

function task(overrides: Record<string, unknown> = {}) {
  return {
    code: "W1-01",
    urn: "urn:mw:work:demo:W1/W1-01",
    planId: "demo",
    waveId: "W1",
    title: "demo task",
    status: "ready",
    tier: "fast",
    risk: "R1",
    attempts: 0,
    ownerFiles: [],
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

function snapshot(tasks: ReturnType<typeof task>[], generatedAt = "2026-11-30T06:00:00.000Z"): ObservatorySnapshot {
  return {
    generatedAt,
    plans: [
      {
        planId: "demo",
        title: "Demo",
        total: tasks.length,
        done: 0,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: [],
        waves: [],
        tasks,
      },
    ],
  } as unknown as ObservatorySnapshot;
}

describe("buildDelta", () => {
  it("returns null when there is no previous snapshot", () => {
    expect(buildDelta(null, snapshot([task()]))).toBeNull();
  });

  it("returns null for two equal snapshots", () => {
    const before = snapshot([task()]);
    const after = snapshot([task()], "2026-11-30T06:00:02.000Z");
    expect(buildDelta(before, after)).toBeNull();
  });

  it("emits one task.update entry for a single status change", () => {
    const before = snapshot([task()]);
    const after = snapshot([task({ status: "done", ready: false, deliveryStage: "verified_dev" })]);
    const frame = buildDelta(before, after);
    expect(frame).not.toBeNull();
    expect(frame?.event).toBe("task.update");
    expect(frame?.tasks).toHaveLength(1);
    expect(frame?.tasks[0].code).toBe("W1-01");
    expect(frame?.tasks[0].status).toBe("done");
  });

  it("emits a new task as an update", () => {
    const before = snapshot([task()]);
    const after = snapshot([task(), task({ code: "W1-02", urn: "urn:mw:work:demo:W1/W1-02" })]);
    const frame = buildDelta(before, after);
    expect(frame?.tasks.map((entry) => entry.code)).toEqual(["W1-02"]);
  });
});
