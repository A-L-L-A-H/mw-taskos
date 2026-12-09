import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { uiSource } from "../obs-source.js";
import { durationFor, tweenValue } from "../../ui/src/lib/motion.js";
import { freshnessOf } from "../../ui/src/lib/freshness.js";
import { buildLanes, laneOf } from "../../ui/src/lib/flowLanes.js";
import type { ObservatoryTaskRow, ObservatorySnapshot } from "../../ui/src/types.js";
import { buildDelta } from "../../src/server/observatory-delta.js";
import { applyDelta, type TaskUpdateFrame } from "../../ui/src/lib/deltaReducer.js";
import { diffSnapshot } from "../../ui/src/lib/snapshotDiff.js";

// --- obs-proofchain.test.ts ---
{
  const root = join(import.meta.dirname, "../..");
  const source = uiSource();
  const styles = readFileSync(join(root, "ui/src/styles/proof-chain.css"), "utf8");

describe("proof chain seals", () => {
  it("marks every proof row with its sealed state", () => {
    expect(source).toContain("data-sealed={proof.envelopeSha256");
  });

  it("marks first-seen proofs as fresh", () => {
    expect(source).toContain("data-fresh=");
    expect(source).toContain("freshProofKeys");
    expect(source).toContain("seenProofsRef");
  });

  it("declares the seal animation and keeps reduced motion working", () => {
    expect(styles).toContain("@keyframes obs-link-seal");
    expect(styles).toContain("data-fresh='true'");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
}

// --- obs-ticker.test.ts ---
{
  const root = join(import.meta.dirname, "../..");
  const source = readFileSync(join(root, "ui/src/components/views/LiveTicker.tsx"), "utf8");
  const styles = readFileSync(join(root, "ui/src/styles/live-ticker.css"), "utf8");

describe("LiveTicker", () => {
  it("is exported as a named component", () => {
    expect(source).toContain("export function LiveTicker");
    expect(source).toContain("LiveTickerProps");
  });

  it("caps the visible events at five by default", () => {
    expect(source).toContain("DEFAULT_MAX = 5");
    expect(source).toContain("max ?? DEFAULT_MAX");
  });

  it("tags each item with its event kind", () => {
    expect(source).toContain("data-kind={event.kind}");
    expect(source).toContain('aria-label={t("legacy.liveActivity")}');
    const enCatalogue = readFileSync(join(root, "ui/src/i18n/en.ts"), "utf8");
    expect(enCatalogue).toContain('"legacy.liveActivity": "Live activity"');
  });

  it("declares the enter animation and honours reduced motion", () => {
    expect(styles).toContain("@keyframes obs-ticker-in");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
}

// --- obs-motion.test.ts ---
{
  const root = join(import.meta.dirname, "../..");

describe("motion tokens", () => {
  it("maps each token to its millisecond duration", () => {
    expect(durationFor("micro")).toBe(120);
    expect(durationFor("standard")).toBe(240);
    expect(durationFor("emphasis")).toBe(480);
  });

  it("interpolates and clamps progress", () => {
    expect(tweenValue(0, 10, 0.5)).toBe(5);
    expect(tweenValue(0, 10, 0)).toBe(0);
    expect(tweenValue(0, 10, 1)).toBe(10);
    expect(tweenValue(0, 10, 2)).toBe(10);
    expect(tweenValue(0, 10, -3)).toBe(0);
  });

  it("declares the micro token in the stylesheet", () => {
    const css = readFileSync(join(root, "ui/src/styles/motion.css"), "utf8");
    expect(css).toContain("--obs-motion-micro: 120ms");
    expect(css).toContain("--obs-motion-standard: 240ms");
    expect(css).toContain("--obs-motion-emphasis: 480ms");
    expect(css).toContain("prefers-reduced-motion");
  });
});
}

// --- obs-pulse.test.ts ---
{
  const root = join(import.meta.dirname, "../..");
  const source = readFileSync(join(root, "ui/src/components/ChangePulse.tsx"), "utf8");
  const styles = readFileSync(join(root, "ui/src/styles/change-pulse.css"), "utf8");

describe("ChangePulse and SkeletonRows", () => {
  it("exports both primitives", () => {
    expect(source).toContain("export function ChangePulse");
    expect(source).toContain("export function SkeletonRows");
  });

  it("accepts a changed boolean and exposes it as a data attribute", () => {
    expect(source).toContain("readonly changed: boolean");
    expect(source).toContain('data-changed={changed ? "true" : "false"}');
    expect(source).toContain('data-pulse={changed ? "on" : "off"}');
  });

  it("marks the skeleton as busy", () => {
    expect(source).toContain('aria-busy="true"');
    expect(source).toContain("obs-skeleton-row");
  });

  it("declares the pulse keyframes and disables them for reduced motion", () => {
    expect(styles).toContain("@keyframes obs-pulse-once");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
}

// --- obs-signal-wiring.test.ts ---
{
  const ui = uiSource();

  describe("signal layer wiring", () => {
  it("mounts the ticker inside the shell", () => {
    expect(ui).toContain('from "./views/LiveTicker"');
    expect(ui).toContain("<LiveTicker events=");
  });

  it("computes a diff against the previous snapshot", () => {
    expect(ui).toContain("diffSnapshot");
    expect(ui).toContain("previousSnapshotRef");
  });

  it("shows a skeleton before the first snapshot arrives", () => {
    expect(ui).toContain("SkeletonRows");
    expect(ui).toContain("snapshot === null");
  });

  it("passes the changed task codes into the command view", () => {
    // Either JSX prop or a spread object literal is acceptable wiring.
    expect(ui).toMatch(/changedTaskCodes[=:]\s*\{?diff\?\.changedTaskCodes/);
    expect(ui).toContain("ChangePulse");
  });

  it("gives the changed rows a data-changed attribute through ChangePulse", () => {
    expect(ui).toContain("data-changed");
  });
});
}

// --- obs-graph.test.ts ---
{
  const root = join(import.meta.dirname, "../..");
  // The map was split into workgraph-map/*; assert the contract over the whole UI
  // so further extraction cannot break this test without breaking the behaviour.
  const source = uiSource();
  const styles = readFileSync(join(root, "ui/src/styles/workgraph.css"), "utf8");

  describe("WorkGraphMap viewport", () => {
  it("registers a non-passive wheel listener that changes the zoom scale", () => {
    expect(source).toContain('addEventListener("wheel"');
    expect(source).toContain("passive: false");
    expect(source).toContain("setZoom");
    expect(source).toContain("Math.min(2.5, Math.max(0.5");
  });

  it("pans with pointer drag", () => {
    expect(source).toContain("handlePointerDown");
    expect(source).toContain("handlePointerMove");
    expect(source).toContain("setOrigin");
  });

  it("applies the transform to a single group", () => {
    expect(source).toMatch(/translate\(\$\{origin\.x\} \$\{origin\.y\}\) scale\(\$\{zoom\}\)/);
  });

  it("tags critical edges and declares the flow animation", () => {
    expect(source).toMatch(/className=\{(isCritical|critical) \? "obs-critical-path" : undefined\}/);
    expect(styles).toContain(".obs-critical-path");
    expect(styles).toContain("@keyframes obs-critical-flow");
  });

  it("imports its stylesheet", () => {
    expect(source).toContain('import "../styles/workgraph.css"');
  });
});
}

// --- obs-heartbeat.test.ts ---
{
  const root = join(import.meta.dirname, "../..");
  const now = Date.parse("2026-11-30T12:00:00.000Z");

function ago(seconds: number): string {
  return new Date(now - seconds * 1000).toISOString();
}

describe("swarm heartbeat freshness", () => {
  it("treats a member seen 30 seconds ago as fresh", () => {
    expect(freshnessOf(ago(30), now)).toBe("fresh");
  });

  it("treats a member seen 120 seconds ago as warm", () => {
    expect(freshnessOf(ago(120), now)).toBe("warm");
  });

  it("treats a member seen 900 seconds ago as stale", () => {
    expect(freshnessOf(ago(900), now)).toBe("stale");
  });

  it("treats an unparseable timestamp as stale instead of throwing", () => {
    expect(freshnessOf("not-a-date", now)).toBe("stale");
  });

  it("declares obs-breathe keyframes in swarm.css bound to the fresh dot", () => {
    const css = readFileSync(join(root, "ui/src/styles/swarm.css"), "utf8");
    expect(css).toContain("@keyframes obs-breathe");
    expect(css).toContain('.obs-card[data-freshness="fresh"] .obs-agent-dot');
    expect(css).toContain("animation: obs-breathe 2s");
  });

  it("stamps data-freshness on the worker card", () => {
    const source = readFileSync(join(root, "ui/src/components/swarm-view/helpers.tsx"), "utf8");
    expect(source).toContain("data-freshness={freshnessOf(member.last_active_at)}");
    expect(source).toContain('className="obs-agent-dot"');
  });
});
}

// --- obs-nav.test.ts ---
{
  const ui = uiSource();

const ORIGINAL_TABS = [
  "command",
  "timeline",
  "swarm",
  "radar",
  "intel",
  "connect",
  "reconciliation",
  "workgraph",
  "operations",
  "proof-chain",
  "workspace-atlas",
  "memory",
  "governance",
  "focus",
];

describe("navigation grouping", () => {
  it("defines consolidated 6-workspace navigation", () => {
    expect(ui).toContain("WORKSPACE_TABS");
    expect(ui).toContain("TAB_GROUPS");
    for (const id of ['"flow"', '"command"', '"swarm"', '"operations"', '"reconciliation"', '"memory"']) {
      expect(ui).toContain(id);
    }
  });

  it("keeps every original tab reachable via aliases", () => {
    for (const tab of ORIGINAL_TABS) {
      expect(ui).toContain(`"${tab}"`);
    }
  });

  it("renders Flow Studio and Workboard inside their consolidated panels", () => {
    expect(ui).toContain('import { FlowBoard } from "../views/FlowBoard"');
    expect(ui).toContain('<TabsContent value="flow">');
    expect(ui).toContain('<TabsContent value="command">');
    expect(ui).toContain("<LiveFlowView");
    expect(ui).toContain("<FlowBoard");
  });

  it("opens the observatory on Flow Studio by default", () => {
    expect(ui).toContain('resolveTabAlias(rawTab)');
    expect(ui).toContain('if (!rawTab) return "flow"');
    expect(ui).toMatch(/useState<[^>]*>\(\s*initialUrl\.tab\s*\)/);
    expect(ui).not.toMatch(/useState<[^>]*>\(\s*"command"\s*\)/);
  });

  it("uses a single aligned TabId union across shell and app helpers", () => {
    const declarations = ui.match(/type TabId =[\s\S]*?;/g) ?? [];
    expect(declarations.length).toBeGreaterThanOrEqual(1);
    for (const declaration of declarations) {
      expect(declaration).toContain('"flow"');
    }
  });
});

// --- obs-flow.test.ts ---
{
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

// --- obs-delta.test.ts ---
{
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
}
}

// --- obs-delta-reducer.test.ts ---
{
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
}

// --- obs-diff.test.ts ---
{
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
}
}
