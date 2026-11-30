import { describe, expect, it } from "vitest";
import { applyDelta, type TaskUpdateFrame } from "../ui/src/lib/deltaReducer.js";
import type { ObservatorySnapshot, ObservatoryTaskRow } from "../ui/src/types.js";

function task(code: string, overrides: Partial<ObservatoryTaskRow> = {}): ObservatoryTaskRow {
  return {
    code,
    urn: `urn:mw:work:demo:W1/${code}`,
    planId: "demo",
    waveId: "W1",
    title: `${code} title`,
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

function snapshot(): ObservatorySnapshot {
  return {
    generatedAt: "2026-11-30T06:00:00.000Z",
    plans: [
      {
        planId: "alpha",
        title: "Alpha",
        total: 2,
        done: 0,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: [],
        waves: [],
        tasks: [task("A1"), task("A2")],
      },
      {
        planId: "beta",
        title: "Beta",
        total: 1,
        done: 0,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: [],
        waves: [],
        tasks: [task("B1")],
      },
    ],
  } as unknown as ObservatorySnapshot;
}

const frame: TaskUpdateFrame = {
  event: "task.update",
  generatedAt: "2026-11-30T06:00:02.000Z",
  tasks: [{ code: "A1", planId: "alpha", status: "done", attempts: 1, ready: false }],
};

describe("applyDelta", () => {
  it("updates the matching task only", () => {
    const next = applyDelta(snapshot(), frame);
    const alpha = next.plans[0];
    expect(alpha.tasks[0].status).toBe("done");
    expect(alpha.tasks[0].attempts).toBe(1);
    expect(alpha.tasks[1].status).toBe("ready");
  });

  it("leaves other plans untouched", () => {
    const before = snapshot();
    const next = applyDelta(before, frame);
    expect(next.plans[1]).toBe(before.plans[1]);
  });

  it("does not mutate the input snapshot", () => {
    const before = snapshot();
    const originalStatus = before.plans[0].tasks[0].status;
    applyDelta(before, frame);
    expect(before.plans[0].tasks[0].status).toBe(originalStatus);
  });

  it("returns the same snapshot when no code matches", () => {
    const before = snapshot();
    const unknown: TaskUpdateFrame = { ...frame, tasks: [{ ...frame.tasks[0], code: "ZZZ" }] };
    expect(applyDelta(before, unknown)).toBe(before);
  });
});
