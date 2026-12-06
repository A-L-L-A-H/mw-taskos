import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildLiveFlowScene,
  classifyMemberLiveness,
  computeVisibleWorldRect,
  fitCameraToBounds,
  hitTestScene,
  isRectVisible,
  isSegmentVisible,
  LABEL_ZOOM_THRESHOLD,
  shouldRenderLabels,
  WAVE_CLUSTER_THRESHOLD,
} from "../ui/src/components/live-flow/layout.js";
import {
  getLiveFlowPalette,
  getLivenessVisualSpec,
} from "../ui/src/components/live-flow/palette.js";
import {
  clampTileSize,
  computeAllWorldTiles,
  computeVisibleTiles,
  getSafePixelDensity,
  MAX_TILE_SIZE,
  WorldTileCache,
} from "../ui/src/components/live-flow/tiles.js";
import {
  buildEcgFlatlinePoints,
  sampleTetherPulses,
} from "../ui/src/components/live-flow/pulses.js";
import {
  cameraFromMinimapPoint,
  computeMinimapFrame,
  computeMinimapViewportRect,
  isPointInMinimap,
} from "../ui/src/components/live-flow/minimap.js";
import type {
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  SwarmMemberRow,
} from "../ui/src/types.js";

function makeTask(
  code: string,
  waveId: string,
  overrides: Partial<ObservatoryTaskRow> = {}
): ObservatoryTaskRow {
  return {
    code,
    urn: `urn:mw:work:moonwitness/taskos:demo:${waveId}/${code}`,
    planId: "demo",
    waveId,
    title: `Task ${code}`,
    status: "todo",
    tier: "standard",
    risk: "R1",
    attempts: 0,
    ownerFiles: [`src/${code.toLowerCase()}.ts`],
    dependsOn: [],
    ready: true,
    kind: "task",
    deliveryStage: "local",
    ownerGlobs: [],
    invariants: [],
    doNot: [],
    verifyCommands: [],
    acceptanceCriteria: [`${code} passes`],
    depth: 0,
    onCriticalPath: false,
    ...overrides,
  };
}

function makeMember(
  name: string,
  overrides: Partial<SwarmMemberRow> = {}
): SwarmMemberRow {
  return {
    name,
    swarm_id: "swarm-1",
    role: "worker",
    runtime: "magpie",
    model: "tier:standard",
    model_tier: "standard",
    state: "working",
    workspace_mode: "share",
    workspace_path: "/repo",
    task_code: "",
    task_urn: "",
    pid: 1234,
    last_read_seq: 10,
    last_post_seq: 10,
    last_active_at: new Date().toISOString(),
    meta_json: "{}",
    ...overrides,
  };
}

function makeSnapshot(
  plan: ObservatoryPlanSnapshot,
  members: SwarmMemberRow[] = [],
  stalledMembers: string[] = []
): ObservatorySnapshot {
  return {
    generatedAt: new Date().toISOString(),
    repoRoot: "/repo",
    plans: [plan],
    health: {
      readyTasks: 0,
      blockedTasks: 0,
      inProgressTasks: 0,
      activeLeases: 0,
      staleLeases: 0,
      dirtyRepositories: 0,
      offlineServices: 0,
      proofCount: 0,
    },
    nextAction: { kind: "idle", label: "Idle", reason: "test" },
    artifacts: [],
    timeline: [],
    leases: [],
    heartbeats: [],
    proofs: [],
    episodes: [],
    services: [],
    detectedAgents: [],
    agentEcosystem: [],
    swarm: {
      session: {
        swarm_id: "swarm-1",
        plan_id: plan.planId,
        title: "Test Swarm",
        coordinator_runtime: "universal",
        workspace_root: "/repo",
        status: "active",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      members,
      messages: [],
      threads: [],
      head: 10,
      stalledMembers,
    },
    repos: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
  };
}

describe("Live Flow Studio — layout, clustering, tiles, frustum, liveness, 311+ perf", () => {
  it("collapses waves with >20 tasks into expandable Wave Cluster pills with progress rings", () => {
    const w1Tasks = Array.from({ length: 26 }, (_, i) =>
      makeTask(`W1.${String(i + 1).padStart(2, "0")}`, "W1", {
        status: i < 13 ? "done" : i === 13 ? "in_progress" : i === 14 ? "blocked" : "todo",
      })
    );
    const w2Tasks = Array.from({ length: 8 }, (_, i) =>
      makeTask(`W2.${String(i + 1).padStart(2, "0")}`, "W2", {
        dependsOn: i === 0 ? ["W1.01"] : [],
      })
    );

    const plan: ObservatoryPlanSnapshot = {
      planId: "cluster-plan",
      title: "Cluster Test Plan",
      total: w1Tasks.length + w2Tasks.length,
      done: 13,
      blocked: 1,
      inProgress: 1,
      pct: 38,
      frontier: [],
      waves: [
        { id: "W1", title: "Big Wave", done: 13, total: 26 },
        { id: "W2", title: "Small Wave", done: 0, total: 8 },
      ],
      tasks: [...w1Tasks, ...w2Tasks],
    };

    const snapshot = makeSnapshot(plan, [
      makeMember("coordinator", { role: "coordinator", state: "working" }),
      makeMember("w1-worker", { task_code: "W1.14", state: "working" }),
    ]);

    expect(WAVE_CLUSTER_THRESHOLD).toBe(20);
    const collapsedScene = buildLiveFlowScene(snapshot, plan);
    expect(collapsedScene.clusters).toHaveLength(1);
    expect(collapsedScene.clusters[0]?.waveId).toBe("W1");
    expect(collapsedScene.clusters[0]?.total).toBe(26);
    expect(collapsedScene.clusters[0]?.done).toBe(13);
    expect(collapsedScene.clusters[0]?.progress).toBeCloseTo(0.5, 5);
    expect(collapsedScene.clusters[0]?.active).toBe(1);
    expect(collapsedScene.clusters[0]?.blocked).toBe(1);
    expect(collapsedScene.taskNodes).toHaveLength(8);
    expect(collapsedScene.leaseTethers).toHaveLength(1);
    expect(collapsedScene.leaseTethers[0]?.targetId).toBe("cluster:W1");

    // Clicking the cluster pill hits the cluster and expanding unclusters all 26 tasks.
    const pill = collapsedScene.clusters[0]!;
    const hit = hitTestScene(collapsedScene, pill.x + 20, pill.y + 20);
    expect(hit?.kind).toBe("cluster");

    const expandedScene = buildLiveFlowScene(snapshot, plan, {
      expandedWaves: new Set(["W1"]),
    });
    expect(expandedScene.clusters).toHaveLength(0);
    expect(expandedScene.taskNodes).toHaveLength(34);
    expect(expandedScene.leaseTethers[0]?.targetId).toBe("task:W1.14");
  });

  it("enforces frustum culling and hides labels when zoom < 0.55", () => {
    expect(LABEL_ZOOM_THRESHOLD).toBe(0.55);
    expect(shouldRenderLabels(0.54)).toBe(false);
    expect(shouldRenderLabels(0.55)).toBe(true);
    expect(shouldRenderLabels(1.0)).toBe(true);

    const frustum = computeVisibleWorldRect(800, 600, { offsetX: -500, offsetY: -200, zoom: 1 }, 0);
    expect(frustum).toEqual({ x: 500, y: 200, width: 800, height: 600 });

    expect(isRectVisible({ x: 600, y: 300, width: 100, height: 50 }, frustum)).toBe(true);
    expect(isRectVisible({ x: 0, y: 0, width: 100, height: 50 }, frustum)).toBe(false);
    expect(isSegmentVisible(10, 10, 80, 80, frustum)).toBe(false);
    expect(isSegmentVisible(400, 300, 650, 400, frustum)).toBe(true);
  });

  it("bounds offscreen world tiles to <= 1024px, caps pixelDensity at 2, and calls .remove() on eviction/clear", () => {
    expect(MAX_TILE_SIZE).toBe(1024);
    expect(clampTileSize(4096)).toBe(1024);
    expect(clampTileSize(512)).toBe(512);
    expect(getSafePixelDensity(3)).toBe(2);
    expect(getSafePixelDensity(1.5)).toBe(1.5);
    expect(getSafePixelDensity(undefined)).toBe(1);

    const worldBounds = { x: 0, y: 0, width: 12_500, height: 4_300 };
    const allTiles = computeAllWorldTiles(worldBounds, 1024);
    expect(allTiles.length).toBe(13 * 5);
    for (const tile of allTiles) {
      expect(tile.width).toBeLessThanOrEqual(1024);
      expect(tile.height).toBeLessThanOrEqual(1024);
      expect(tile.width).toBeGreaterThan(0);
      expect(tile.height).toBeGreaterThan(0);
    }

    const visibleTiles = computeVisibleTiles(
      worldBounds,
      { x: 1050, y: 100, width: 900, height: 800 },
      1024
    );
    expect(visibleTiles.length).toBe(1);
    expect(visibleTiles[0]?.col).toBe(1);
    expect(visibleTiles[0]?.row).toBe(0);

    // StrictMode / LRU cleanup test: every Graphics tile gets .remove() called.
    const cache = new WorldTileCache(4);
    const removedKeys: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const coord = allTiles[i]!;
      cache.set(
        coord,
        {
          remove: vi.fn(() => {
            removedKeys.push(coord.key);
          }),
        },
        "sig-1"
      );
    }
    expect(cache.size).toBe(4);
    expect(removedKeys).toHaveLength(2);

    cache.clear();
    expect(cache.size).toBe(0);
    expect(removedKeys).toHaveLength(6);
  });

  it("exposes distinct color+shape liveness visual channels, pulses, ECG flatline, blocker glow, and escalation arcs", () => {
    const alive = getLivenessVisualSpec("alive");
    const idle = getLivenessVisualSpec("idle");
    const working = getLivenessVisualSpec("working");
    const stalled = getLivenessVisualSpec("stalled");
    const dead = getLivenessVisualSpec("dead");
    const crashed = getLivenessVisualSpec("crashed");
    const zombie = getLivenessVisualSpec("zombie");

    expect(alive.shape).toBe("solid-circle");
    expect(alive.ring).toBe("breathing");
    expect(idle.shape).toBe("solid-circle");

    expect(working.shape).toBe("rotating-arc");
    expect(working.ring).toBe("clockwise-arc");
    expect(working.hasPulses).toBe(true);

    expect(stalled.shape).toBe("warning-triangle");
    expect(stalled.ring).toBe("dashed-orange");

    for (const spec of [dead, crashed, zombie]) {
      expect(spec.shape).toBe("dead-x-ecg");
      expect(spec.ring).toBe("double-red");
      expect(spec.hasEcgFlatline).toBe(true);
      expect(spec.assertiveAlert).toBe(true);
    }

    // Color-blind distinctness: 4 groups have 4 distinct shapes and 4 distinct ring styles.
    expect(new Set([alive.shape, working.shape, stalled.shape, dead.shape]).size).toBe(4);
    expect(new Set([alive.ring, working.ring, stalled.ring, dead.ring]).size).toBe(4);

    // Riot Comic skin palette differs from studio palette.
    const studioPalette = getLiveFlowPalette("studio");
    const riotPalette = getLiveFlowPalette("riot-comic");
    expect(riotPalette.hardShadowOffset).toBeGreaterThan(studioPalette.hardShadowOffset);
    expect(riotPalette.background).not.toBe(studioPalette.background);

    // Build scene with blocker glow, escalation arc, and dead/stalled/working agents.
    const t1 = makeTask("T1", "W1", { status: "in_progress", onCriticalPath: true });
    const t2 = makeTask("T2", "W2", {
      status: "blocked",
      dependsOn: ["T1"],
      attempts: 3,
      tier: "deep",
      onCriticalPath: true,
    });
    const plan: ObservatoryPlanSnapshot = {
      planId: "liveness-plan",
      title: "Liveness Plan",
      total: 2,
      done: 0,
      blocked: 1,
      inProgress: 1,
      pct: 0,
      frontier: ["T1"],
      waves: [
        { id: "W1", title: "Wave 1", done: 0, total: 1 },
        { id: "W2", title: "Wave 2", done: 0, total: 1 },
      ],
      tasks: [t1, t2],
    };

    const nowMs = Date.now();
    const zombieMember = makeMember("w-zombie", {
      state: "working",
      last_active_at: new Date(nowMs - 45 * 60_000).toISOString(),
    });
    expect(classifyMemberLiveness(zombieMember, new Set(), nowMs)).toBe("zombie");

    const snapshot = makeSnapshot(
      plan,
      [
        makeMember("coordinator", { role: "coordinator", state: "working" }),
        makeMember("w-active", { state: "working", task_code: "T1" }),
        makeMember("w-stalled", { state: "working", task_code: "T2" }),
        makeMember("w-crashed", {
          state: "errored",
          meta_json: JSON.stringify({ crash_reason: "SIGKILL" }),
        }),
        zombieMember,
      ],
      ["w-stalled"]
    );

    const scene = buildLiveFlowScene(snapshot, plan, { nowMs });
    expect(scene.deadAgents.map((a) => a.name).sort()).toEqual(["w-crashed", "w-zombie"]);
    expect(scene.stalledAgents.map((a) => a.name)).toEqual(["w-stalled"]);
    expect(scene.dependencyEdges.some((e) => e.isBlockerGlow)).toBe(true);
    expect(scene.escalationArcs.some((a) => a.taskCode === "T2")).toBe(true);
    expect(scene.hierarchyEdges.length).toBeGreaterThanOrEqual(4);

    // Tether packet pulses: working produces animated packets; reducedMotion produces 1 static midpoint; stalled produces none.
    const workingTether = scene.leaseTethers.find((t) => t.agentName === "w-active")!;
    const stalledTether = scene.leaseTethers.find((t) => t.agentName === "w-stalled")!;
    expect(sampleTetherPulses(workingTether, 1.25, false)).toHaveLength(3);
    expect(sampleTetherPulses(workingTether, 1.25, true)).toHaveLength(1);
    expect(sampleTetherPulses(stalledTether, 1.25, false)).toHaveLength(0);

    const ecg = buildEcgFlatlinePoints(100, 100, 50);
    expect(ecg.length).toBeGreaterThanOrEqual(5);

    // Interactive mini-map viewport math
    const cam = fitCameraToBounds(scene.worldBounds, 960, 560);
    const frame = computeMinimapFrame(960, 560, scene.worldBounds);
    expect(isPointInMinimap(frame.x + 10, frame.y + 10, frame)).toBe(true);
    const vp = computeMinimapViewportRect(960, 560, scene.worldBounds, frame, cam);
    expect(vp.width).toBeGreaterThanOrEqual(8);
    expect(vp.height).toBeGreaterThanOrEqual(8);
    const pannedCam = cameraFromMinimapPoint(
      frame.x + frame.width / 2,
      frame.y + frame.height / 2,
      960,
      560,
      scene.worldBounds,
      frame,
      cam
    );
    expect(pannedCam.zoom).toBe(cam.zoom);
  });

  it("handles 311+ task WorkGraph layout well under performance budget (< 150ms)", () => {
    const tasks: ObservatoryTaskRow[] = [];
    const waves: Array<{ id: string; title: string; done: number; total: number }> = [];

    // 8 waves totaling 340 tasks (waves with >20 auto-cluster, plus one small wave).
    const waveSizes = [45, 50, 48, 42, 55, 44, 40, 16];
    let prevCode: string | null = null;
    waveSizes.forEach((size, wIdx) => {
      const waveId = `W${wIdx + 1}`;
      let done = 0;
      for (let t = 0; t < size; t += 1) {
        const code = `${waveId}.${String(t + 1).padStart(2, "0")}`;
        const isDone = wIdx < 4;
        if (isDone) done += 1;
        tasks.push(
          makeTask(code, waveId, {
            status: isDone ? "done" : t === 0 ? "in_progress" : "todo",
            dependsOn: prevCode ? [prevCode] : [],
            onCriticalPath: t === 0,
          })
        );
        prevCode = code;
      }
      waves.push({ id: waveId, title: `Wave ${wIdx + 1}`, done, total: size });
    });

    expect(tasks.length).toBeGreaterThanOrEqual(311);
    const plan: ObservatoryPlanSnapshot = {
      planId: "scale-340",
      title: "340-Task Stress Plan",
      total: tasks.length,
      done: waves.reduce((sum, w) => sum + w.done, 0),
      blocked: 0,
      inProgress: 4,
      pct: 55,
      frontier: ["W5.01"],
      waves,
      tasks,
    };
    const snapshot = makeSnapshot(plan, [
      makeMember("coordinator", { role: "coordinator" }),
      makeMember("w5-a", { task_code: "W5.01", state: "working" }),
      makeMember("w8-a", { task_code: "W8.01", state: "working" }),
    ]);

    const t0 = performance.now();
    const collapsedScene = buildLiveFlowScene(snapshot, plan);
    const collapsedMs = performance.now() - t0;

    expect(collapsedScene.clusters).toHaveLength(7);
    expect(collapsedScene.taskNodes).toHaveLength(16);
    expect(collapsedMs).toBeLessThan(150);

    // Even fully expanded (all 340 nodes unclustered), layout + tile bounds remain fast & bounded.
    const t1 = performance.now();
    const expandedScene = buildLiveFlowScene(snapshot, plan, {
      expandedWaves: new Set(waves.map((w) => w.id)),
    });
    const expandedMs = performance.now() - t1;

    expect(expandedScene.taskNodes).toHaveLength(340);
    expect(expandedMs).toBeLessThan(200);

    const tiles = computeAllWorldTiles(expandedScene.worldBounds, 1024);
    expect(tiles.every((tile) => tile.width <= 1024 && tile.height <= 1024)).toBe(true);
  });

  it("contains zero external CDN URLs in Live Flow Studio modules (ADR-005 offline guarantee)", async () => {
    const repoRoot = join(import.meta.dirname, "..");
    const files = [
      "ui/src/components/views/LiveFlowView.tsx",
      "ui/src/components/live-flow/LiveFlowCanvas.tsx",
      "ui/src/components/live-flow/LiveFlowStudio.tsx",
      "ui/src/components/live-flow/layout.ts",
      "ui/src/components/live-flow/tiles.ts",
      "ui/src/components/live-flow/palette.ts",
      "ui/src/components/live-flow/pulses.ts",
      "ui/src/components/live-flow/minimap.ts",
    ];
    for (const rel of files) {
      const content = await readFile(join(repoRoot, rel), "utf8");
      expect(content).not.toMatch(/https?:\/\/(cdn\.|unpkg\.|cdnjs\.|jsdelivr)/i);
    }
  });
});
