import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TAB_ALIASES,
  TAB_GROUPS,
  TAB_LABELS,
  WORKSPACE_TABS,
  resolveTabAlias,
  resolveTabSubmode,
  type TabId,
} from "../ui/src/components/observatory-shell/constants.js";
import { tabForTarget, tabForVerify } from "../ui/src/lib/tab-routing.js";
import {
  applyAgentDelta,
  applyDelta,
  applyEscalationDelta,
  applyLeaseDelta,
  applySwarmDelta,
} from "../ui/src/lib/deltaReducer.js";
import type { ObservatorySnapshot } from "../ui/src/types.js";

const ROOT = join(import.meta.dirname, "..");

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function makeSnapshot(): ObservatorySnapshot {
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
    escalations: [],
    repos: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
  };
}

describe("W5.02 Observatory IA Consolidation & UI Contracts", () => {
  it("consolidates primary navigation into exactly 6 workspaces", () => {
    const expectedIds: TabId[] = [
      "flow",
      "command",
      "swarm",
      "operations",
      "reconciliation",
      "memory",
    ];
    expect(WORKSPACE_TABS.map((w) => w.id)).toEqual(expectedIds);
    expect(Object.keys(TAB_LABELS)).toEqual(expectedIds);
    expect(TAB_LABELS).toEqual({
      flow: "Flow Studio",
      command: "Workboard",
      swarm: "Fleet & Swarm",
      operations: "Leases & Watchdog",
      reconciliation: "Proofs & Sync",
      memory: "Workspaces & Brain",
    });
    expect(TAB_GROUPS.flatMap((g) => g.tabs)).toEqual(expectedIds);
  });

  it("maps all 17 legacy tab IDs cleanly via resolveTabAlias and resolveTabSubmode", () => {
    const legacyIds = [
      "flow",
      "riot",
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
      "settings",
    ];
    const valid = new Set<TabId>(WORKSPACE_TABS.map((w) => w.id));
    for (const oldId of legacyIds) {
      expect(TAB_ALIASES[oldId]).toBeDefined();
      const mapped = resolveTabAlias(oldId);
      expect(valid.has(mapped)).toBe(true);
    }

    expect(resolveTabAlias("riot")).toBe("flow");
    expect(resolveTabAlias("workgraph")).toBe("flow");
    expect(resolveTabAlias("radar")).toBe("swarm");
    expect(resolveTabAlias("intel")).toBe("swarm");
    expect(resolveTabAlias("governance")).toBe("operations");
    expect(resolveTabAlias("proof-chain")).toBe("reconciliation");
    expect(resolveTabAlias("timeline")).toBe("reconciliation");
    expect(resolveTabAlias("connect")).toBe("reconciliation");
    expect(resolveTabAlias("workspace-atlas")).toBe("memory");
    expect(resolveTabAlias("settings")).toBe("memory");
    expect(resolveTabAlias("unknown-xyz")).toBe("flow");
    expect(resolveTabAlias(null)).toBe("flow");

    expect(resolveTabSubmode("riot")).toBe("riot");
    expect(resolveTabSubmode("workgraph")).toBe("workgraph");
    expect(resolveTabSubmode("proof-chain")).toBe("proofs");
    expect(resolveTabSubmode("settings")).toBe("settings");

    expect(valid.has(tabForTarget("workgraph", "inspect"))).toBe(true);
    expect(valid.has(tabForTarget("proof-chain", "verify"))).toBe(true);
    expect(valid.has(tabForVerify("proof"))).toBe(true);
  });

  it("merges task.update, agent.delta, swarm.delta, lease.delta, and escalation.delta frames", () => {
    const s0 = makeSnapshot();

    const s1 = applyDelta(s0, {
      event: "task.update",
      generatedAt: "2026-12-06T22:01:00.000Z",
      tasks: [{ code: "T01", planId: "p1", status: "in_progress", attempts: 1, ready: false }],
    });
    expect(s1.plans[0]?.tasks[0]?.status).toBe("in_progress");
    expect(s1.health.inProgressTasks).toBe(1);

    const s2 = applyAgentDelta(s1, {
      event: "agent.delta",
      generatedAt: "2026-12-06T22:01:01.000Z",
      upsertedSessions: [
        {
          id: "sess-1",
          agentId: "codex",
          agentName: "Codex",
          category: "cli",
          sessionId: "swarm-w1",
          status: "working",
          source: "heartbeat",
          lastSeenAt: "2026-12-06T22:01:01.000Z",
        },
      ],
      removedSessionIds: [],
    });
    expect(s2.agentSessions).toHaveLength(1);

    const s3 = applySwarmDelta(s2, {
      event: "swarm.delta",
      generatedAt: "2026-12-06T22:01:02.000Z",
      upsertedMembers: [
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
          last_post_seq: 1,
          last_active_at: "2026-12-06T22:01:02.000Z",
          meta_json: "{}",
        },
      ],
      removedMemberNames: [],
      newMessages: [
        {
          seq: 1,
          swarm_id: "default",
          agent: "w1",
          kind: "post",
          text: "working on T01",
          mentions_json: "[]",
          task_code: "T01",
          created_at: "2026-12-06T22:01:02.000Z",
        },
      ],
      head: 1,
      stalledMembers: [],
    });
    expect(s3.swarm.members).toHaveLength(1);
    expect(s3.swarm.messages).toHaveLength(1);
    expect(s3.swarm.head).toBe(1);

    const s4 = applyLeaseDelta(s3, {
      event: "lease.delta",
      generatedAt: "2026-12-06T22:01:03.000Z",
      upserted: [
        {
          taskUrn: "urn:mw:work:o/r:p1:W0/T01",
          agentRuntime: "codex",
          sessionId: "swarm-w1",
          modelTier: "fast",
          acquiredAt: "2026-12-06T22:01:03.000Z",
          expiresAt: "2026-12-06T22:11:03.000Z",
          renewedAt: "2026-12-06T22:01:03.000Z",
        },
      ],
      removed: [],
      activeLeases: 1,
      staleLeases: 0,
    });
    expect(s4.leases).toHaveLength(1);
    expect(s4.health.activeLeases).toBe(1);

    const s5 = applyEscalationDelta(s4, {
      event: "escalation.delta",
      generatedAt: "2026-12-06T22:01:04.000Z",
      added: [
        {
          id: "stall:w1",
          kind: "member_stalled",
          target: "w1",
          taskCode: "T01",
          severity: "warn",
          summary: "@w1 stalled",
          at: "2026-12-06T22:01:04.000Z",
        },
      ],
      resolvedIds: [],
      activeCount: 1,
    });
    expect(s5.escalations).toHaveLength(1);
  });

  it("routes all mutating HTTP requests in ui/src through taskOsFetch (zero raw mutating fetch)", () => {
    const uiSrcDir = join(ROOT, "ui", "src");
    const files = walkTsFiles(uiSrcDir);
    const violations: string[] = [];

    for (const file of files) {
      if (file.endsWith("app-actions.ts")) continue;
      const content = readFileSync(file, "utf8");
      const rawPostRe = /\bfetch\s*\([^)]*\{[\s\S]{0,200}method\s*:\s*["'`](?:POST|PUT|PATCH|DELETE)["'`]/gi;
      if (rawPostRe.test(content)) {
        violations.push(file);
      }
    }

    expect(violations).toEqual([]);
  });

  it("wires LiveFlowView, sticky Telemetry Bar, virtualized Workboard, ORM controls, and TaskDrawer actions", () => {
    const tabPanels = readFileSync(join(ROOT, "ui/src/components/observatory-shell/TabPanels.tsx"), "utf8");
    expect(tabPanels).toContain('import("../views/LiveFlowView")');
    expect(tabPanels).toContain("onSwitchToWorkboard={() => onNavigateTab(\"command\")}");

    const health = readFileSync(join(ROOT, "ui/src/components/observatory-shell/HealthAndMetrics.tsx"), "utf8");
    expect(health).toContain("obs-telemetry-bar");
    expect(health).toContain("SSE:");
    expect(health).toContain("ORM:");

    const flowBoard = readFileSync(join(ROOT, "ui/src/components/views/FlowBoard.tsx"), "utf8");
    expect(flowBoard).toContain("VirtualizedWindow");

    const taskList = readFileSync(join(ROOT, "ui/src/components/command-view/TaskList.tsx"), "utf8");
    expect(taskList).toContain("VirtualizedWindow");

    const drawer = readFileSync(join(ROOT, "ui/src/components/command-view/TaskDrawer.tsx"), "utf8");
    expect(drawer).toContain("Restart / Spawn");
    expect(drawer).toContain("Escalate");
    expect(drawer).toContain("Handoff");
    expect(drawer).toContain("legacy.reapLease");

    const rec = readFileSync(join(ROOT, "ui/src/components/views/ReconciliationView.tsx"), "utf8");
    expect(rec).toContain("reconciliation.check");
    expect(rec).toContain("reconciliation.apply");
    expect(rec).toContain("reconciliation.pull");
    expect(rec).toContain("/board/projects?plan=");

    // Labels live in the catalogue now; keep the English contract explicit.
    const enCatalogue = readFileSync(join(ROOT, "ui/src/i18n/en.ts"), "utf8");
    expect(enCatalogue).toContain('"legacy.reapLease": "Reap Lease"');
    expect(enCatalogue).toContain('"reconciliation.check": "Check ORM Diff"');
    expect(enCatalogue).toContain('"reconciliation.apply": "Apply ORM"');
    expect(enCatalogue).toContain('"reconciliation.pull": "Pull Human Edits"');
  });

  it("pre-declares the regeneratorRuntime global before importing p5 so the strict CSP never sees Function()", () => {
    // p5's bundled regenerator-runtime installs itself via
    // `try { regeneratorRuntime = rt } catch { Function("r", "regeneratorRuntime = r")(rt) }`.
    // ES-module strict mode makes the bare assignment throw unless the binding exists,
    // and the Observatory CSP (no 'unsafe-eval') turns the Function() fallback into a
    // fatal EvalError that kills the Live Flow canvas. The boot path must therefore
    // pre-declare the global binding before import("p5") and the CSP must stay strict.
    const canvas = readFileSync(
      join(ROOT, "ui/src/components/live-flow/LiveFlowCanvas.tsx"),
      "utf8"
    );
    const bootIdx = canvas.indexOf("const boot = async () => {");
    expect(bootIdx).toBeGreaterThan(-1);
    const guardIdx = canvas.indexOf('"regeneratorRuntime" in globalScope');
    const importIdx = canvas.indexOf('await import("p5")');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(importIdx).toBeGreaterThan(guardIdx);

    const http = readFileSync(join(ROOT, "src/server/observatory-http.ts"), "utf8");
    expect(http).toContain("default-src 'self'");
    expect(http).not.toContain("unsafe-eval");
  });
});
