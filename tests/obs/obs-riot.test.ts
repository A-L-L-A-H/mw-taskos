import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeRiotSceneGraph,
  buildMangaFeedItems,
  hitTestRiotNode,
} from "../../ui/src/components/riot/riot-graph.js";
import type { ObservatoryPlanSnapshot, ObservatorySnapshot } from "../../ui/src/types.js";

function samplePlan(): ObservatoryPlanSnapshot {
  return {
    planId: "demo-plan",
    title: "MoonWitness Sovereign",
    total: 4,
    done: 3,
    blocked: 0,
    inProgress: 1,
    pct: 75,
    frontier: ["T04"],
    waves: [
      { id: "W1", title: "Stateless Control", done: 2, total: 2 },
      { id: "W2", title: "Board Onboarding", done: 1, total: 2 },
    ],
    tasks: [
      {
        code: "T01",
        urn: "urn:mw:work:mw/demo:demo-plan:W1/T01",
        planId: "demo-plan",
        waveId: "W1",
        title: "Bootstrap",
        status: "done",
        tier: "fast",
        risk: "R1",
        attempts: 1,
        ownerFiles: ["src/a.ts"],
        dependsOn: [],
        ready: false,
        kind: "task",
        deliveryStage: "verified_dev",
        ownerGlobs: [],
        invariants: [],
        doNot: [],
        verifyCommands: [],
        acceptanceCriteria: [],
        depth: 0,
        onCriticalPath: true,
      },
      {
        code: "T04",
        urn: "urn:mw:work:mw/demo:demo-plan:W2/T04",
        planId: "demo-plan",
        waveId: "W2",
        title: "Seal UI",
        status: "in_progress",
        tier: "standard",
        risk: "R2",
        attempts: 1,
        ownerFiles: ["src/b.ts"],
        dependsOn: ["T01"],
        ready: true,
        kind: "task",
        deliveryStage: "local",
        ownerGlobs: [],
        invariants: [],
        doNot: [],
        verifyCommands: [],
        acceptanceCriteria: [],
        depth: 1,
        onCriticalPath: true,
      },
    ],
  };
}

function sampleSnapshot(plan: ObservatoryPlanSnapshot): ObservatorySnapshot {
  return {
    generatedAt: "2026-12-01T14:00:00.000Z",
    repoRoot: "Z:/repo/mw-taskos",
    plans: [plan],
    health: {
      readyTasks: 1,
      blockedTasks: 0,
      inProgressTasks: 1,
      activeLeases: 1,
      staleLeases: 0,
      dirtyRepositories: 0,
      offlineServices: 0,
      proofCount: 3,
    },
    nextAction: {
      kind: "verify",
      label: "Verify T04",
      planId: "demo-plan",
      taskCode: "T04",
      reason: "frontier active",
    },
    artifacts: [],
    timeline: [
      {
        id: "ev-1",
        kind: "proof",
        at: "2026-12-01T13:59:55.000Z",
        label: "Proof sealed",
        detail: "W1 sealed",
        planId: "demo-plan",
        taskCode: "T01",
      },
    ],
    leases: [],
    heartbeats: [],
    proofs: [],
    episodes: [],
    services: [{ id: "magpie", name: "Magpie AI", port: 3425, url: "http://127.0.0.1:3425", online: true, latencyMs: 12 }],
    detectedAgents: [{ id: "claude", name: "Claude Code", processCount: 1 }],
    agentEcosystem: [],
    agentSessions: [
      {
        id: "sess-claude",
        agentId: "claude",
        agentName: "Claude Code",
        category: "cli",
        sessionId: "pid-101",
        status: "working",
        model: "claude-fable-5-2",
        projectName: "mw-taskos",
        source: "process",
        lastSeenAt: "2026-12-01T14:00:00.000Z",
      },
      {
        id: "sess-qoder",
        agentId: "qoder",
        agentName: "Qoder",
        category: "ide",
        sessionId: "pid-202",
        status: "active",
        model: "auto / default",
        projectName: "mw-taskos",
        source: "process",
        lastSeenAt: "2026-12-01T13:58:00.000Z",
      },
    ],
    swarm: {
      session: null,
      members: [],
      messages: [
        {
          seq: 1,
          swarm_id: "default",
          agent: "claude-1",
          kind: "post",
          text: "Routing lightning zap!",
          mentions_json: "[]",
          task_code: "T04",
          created_at: "2026-12-01T13:59:59.000Z",
        },
      ],
      threads: [],
      head: 1,
      stalledMembers: [],
    },
    repos: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
  };
}

describe("MoonWitness Riot Stage", () => {
  it("computes bounded coordinates across all five Persona-5 layouts and boss HP", () => {
    const plan = samplePlan();
    const snap = sampleSnapshot(plan);

    for (const layout of ["war", "stage", "beams", "orbit", "lanes"] as const) {
      const graph = computeRiotSceneGraph(snap, plan, layout, 1000, 600);
      expect(graph.bossHpRemainingPct).toBe(25);
      expect(graph.bossDone).toBe(3);
      expect(graph.bossTotal).toBe(4);
      expect(graph.nodes.some((n) => n.kind === "boss")).toBe(true);
      expect(graph.nodes.some((n) => n.kind === "agent" && n.label === "Claude Code")).toBe(true);
      expect(graph.nodes.some((n) => n.kind === "wave")).toBe(true);
      expect(graph.beams.length).toBeGreaterThanOrEqual(4);
      for (const node of graph.nodes) {
        expect(node.x).toBeGreaterThan(0);
        expect(node.x).toBeLessThan(1000);
        expect(node.y).toBeGreaterThan(0);
        expect(node.y).toBeLessThan(600);
      }
    }
  });

  it("hit-tests boss and wave nodes accurately", () => {
    const plan = samplePlan();
    const snap = sampleSnapshot(plan);
    const graph = computeRiotSceneGraph(snap, plan, "war", 1000, 600);
    const boss = graph.nodes.find((n) => n.kind === "boss")!;
    expect(hitTestRiotNode(graph, boss.x, boss.y)?.id).toBe(boss.id);
    expect(hitTestRiotNode(graph, -500, -500)).toBeNull();
  });

  it("merges and filters Live Manga Feed items newest-first", () => {
    const plan = samplePlan();
    const snap = sampleSnapshot(plan);
    const clash = [{ id: "c1", at: "2026-12-01T14:00:05.000Z", combo: 112, headline: "ALL-OUT!", detail: "Boss hit", taskCode: "T04" }];
    const allItems = buildMangaFeedItems(snap, clash, "", "all");
    expect(allItems.some((i) => i.category === "clash")).toBe(true);
    expect(allItems[0]?.id).toBe("c1");

    const claudeItems = buildMangaFeedItems(snap, clash, "Claude", "all");
    expect(claudeItems.some((i) => i.agent === "Claude Code")).toBe(true);
    expect(claudeItems.every((i) => `${i.agent} ${i.headline} ${i.detail}`.toLowerCase().includes("claude"))).toBe(true);
  });

  it("enforces unified Riot Design System consistency across dark, light, and high-contrast themes", () => {
    const root = join(import.meta.dirname, "../..");
    const mainTsx = readFileSync(join(root, "ui/src/main.tsx"), "utf8");
    const riotThemeCss = readFileSync(join(root, "ui/src/styles/riot-theme.css"), "utf8");

    expect(mainTsx).toContain('import "./styles/riot-theme.css";');
    expect(riotThemeCss).toContain('[data-theme="light"]');
    expect(riotThemeCss).toContain('[data-theme="high-contrast"]');
    expect(riotThemeCss).toContain(".obs-next-action-bar");
    expect(riotThemeCss).toContain(".mw-ui-jagged-svg");
    expect(riotThemeCss).toContain("prefers-reduced-motion: reduce");
  });
});
