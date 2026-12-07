import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildLanes, laneOf } from "../../ui/src/lib/flowLanes.js";
import type { ObservatoryTaskRow } from "../../ui/src/types.js";

const root = join(import.meta.dirname, "../..");

function task(code: string, overrides: Partial<ObservatoryTaskRow> = {}): ObservatoryTaskRow {
  return {
    code,
    urn: `urn:mw:work:demo:W1/${code}`,
    planId: "demo",
    waveId: "W1",
    title: code,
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

describe("FlowBoard lanes", () => {
  it("returns the six lanes in flow order", () => {
    const lanes = buildLanes([]);
    expect(lanes.map((lane) => lane.id)).toEqual([
      "backlog",
      "ready",
      "claimed",
      "verifying",
      "blocked",
      "sealed",
    ]);
  });

  it("routes a blocked task to blocked and pending/backlog tasks to backlog", () => {
    expect(laneOf(task("B1", { status: "blocked", ready: false }))).toBe("blocked");
    expect(laneOf(task("P1", { status: "backlog", ready: false }))).toBe("backlog");
    expect(laneOf(task("P2", { status: "pending", ready: false }))).toBe("backlog");
    expect(laneOf(task("C1", { status: "in_progress", ready: false }))).toBe("claimed");
  });

  it("routes a done task to sealed", () => {
    expect(laneOf(task("D1", { status: "done", ready: false }))).toBe("sealed");
  });

  it("routes a review task to verifying", () => {
    expect(laneOf(task("R1", { status: "review", ready: false }))).toBe("verifying");
  });

  it("marks cards with lane, changed, and blocked attributes", () => {
    const source = readFileSync(join(root, "ui/src/components/views/FlowBoard.tsx"), "utf8");
    expect(source).toContain("data-lane={id}");
    expect(source).toContain('data-changed={changed ? "true" : "false"}');
    expect(source).toContain('data-blocked={blocked ? "true" : "false"}');
    expect(source).toContain("export function FlowBoard");
  });
});
