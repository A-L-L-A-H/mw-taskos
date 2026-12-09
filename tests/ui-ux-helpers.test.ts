/**
 * Unit tests for UI/UX pure helper modules: motion, tab routing, shell theme & aliases,
 * focus mode tiles, and snapshot diffing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { durationFor, prefersReducedMotion, tweenValue } from "../ui/src/lib/motion.js";
import { tabForTarget, tabForVerify } from "../ui/src/lib/tab-routing.js";
import {
  applyThemeDom,
  readInitialDensity,
  readInitialMode,
  resolveTabAlias,
  resolveTabSubmode,
} from "../ui/src/components/observatory-shell/constants.js";
import { buildTiles } from "../ui/src/components/focusTiles.js";
import { diffSnapshot } from "../ui/src/lib/snapshotDiff.js";
import type { ObservatorySnapshot } from "../ui/src/types.js";

const g = globalThis as Record<string, unknown>;

function stubGlobal(key: string, value: unknown): () => void {
  const desc = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  return () => {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete g[key];
  };
}

function makeSnapshot(overrides: Partial<ObservatorySnapshot> = {}): ObservatorySnapshot {
  return {
    generatedAt: "2026-12-09T10:00:00.000Z",
    repoRoot: "/repo",
    plans: [
      {
        planId: "p1",
        title: "Plan 1",
        done: 0,
        total: 1,
        blocked: 0,
        inProgress: 0,
        pct: 0,
        frontier: ["T01"],
        waves: [{ id: "W0", title: "Wave 0", done: 0, total: 1 }],
        tasks: [
          {
            urn: "urn:mw:work:org/repo:p1:W0/T01",
            code: "T01",
            planId: "p1",
            waveId: "W0",
            title: "Task 1",
            kind: "task",
            status: "todo",
            deliveryStage: "local",
            tier: "fast",
            risk: "R1",
            attempts: 0,
            dependsOn: [],
            ownerFiles: ["src/a.ts"],
            ownerGlobs: [],
            invariants: [],
            doNot: [],
            verifyCommands: [],
            acceptanceCriteria: [],
            ready: true,
            depth: 0,
            onCriticalPath: true,
          },
        ],
      },
    ],
    leases: [],
    heartbeats: [],
    proofs: [],
    episodes: [],
    swarm: {
      session: null,
      members: [],
      threads: [],
      messages: [],
      stalledMembers: [],
      head: 0,
    },
    services: [
      { id: "daemon", name: "Daemon", port: 4550, url: "http://127.0.0.1:4550", online: true, latencyMs: 3 },
      { id: "ollama", name: "Ollama", port: 11434, url: "http://127.0.0.1:11434", online: false, latencyMs: 0 },
    ],
    repos: [],
    detectedAgents: [],
    agentEcosystem: [],
    agentSessions: [],
    dag: [],
    serviceSamples: [],
    episodeMetadata: [],
    health: {
      readyTasks: 3,
      blockedTasks: 2,
      inProgressTasks: 0,
      activeLeases: 1,
      staleLeases: 1,
      dirtyRepositories: 0,
      offlineServices: 1,
      proofCount: 4,
    },
    nextAction: { kind: "claim", label: "Claim T01", reason: "frontier ready", target: "T01" },
    timeline: [],
    artifacts: [],
    ...overrides,
  };
}

describe("ui/lib/motion & ui/lib/tab-routing", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("provides standard motion durations and clamped tweening", () => {
    expect(durationFor("micro")).toBe(120);
    expect(durationFor("standard")).toBe(240);
    expect(durationFor("emphasis")).toBe(480);

    expect(tweenValue(10, 20, -0.5)).toBe(10);
    expect(tweenValue(10, 20, 0.5)).toBe(15);
    expect(tweenValue(10, 20, 1.5)).toBe(20);
  });

  it("checks prefersReducedMotion safely with and without matchMedia", () => {
    cleanups.push(stubGlobal("matchMedia", undefined));
    expect(prefersReducedMotion()).toBe(false);

    cleanups.push(stubGlobal("matchMedia", () => ({ matches: true })));
    expect(prefersReducedMotion()).toBe(true);

    cleanups.push(stubGlobal("matchMedia", () => { throw new Error("unsupported"); }));
    expect(prefersReducedMotion()).toBe(false);
  });

  it("routes action targets and verification targets to expected workspace tabs", () => {
    expect(tabForTarget("anything", "inspect")).toBe("command");
    expect(tabForTarget("anything", "claim")).toBe("operations");
    expect(tabForTarget("proof-chain", "navigate")).toBe("reconciliation");
    expect(tabForTarget("swarm-board", "navigate")).toBe("swarm");
    expect(tabForTarget("memory-atlas", "navigate")).toBe("memory");
    expect(tabForTarget("unknown-target", "navigate")).toBe("flow");

    expect(tabForVerify("proof-envelope")).toBe("reconciliation");
    expect(tabForVerify("workgraph-node")).toBe("flow");
    expect(tabForVerify("lease-check")).toBe("operations");
  });
});

describe("ui/observatory-shell theme, density & tab aliases", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("resolves canonical tab aliases and submodes case-insensitively", () => {
    expect(resolveTabAlias(null)).toBe("flow");
    expect(resolveTabAlias("  RIOT  ")).toBe("flow");
    expect(resolveTabAlias("governance")).toBe("operations");
    expect(resolveTabAlias("unknown")).toBe("flow");

    expect(resolveTabSubmode(undefined)).toBeUndefined();
    expect(resolveTabSubmode("RIOT")).toBe("riot");
    expect(resolveTabSubmode("proof-chain")).toBe("proofs");
    expect(resolveTabSubmode("workspaces")).toBe("atlas");
    expect(resolveTabSubmode("settings")).toBe("settings");
    expect(resolveTabSubmode("flow")).toBeUndefined();
  });

  it("reads initial theme/density and updates DOM + localStorage safely", () => {
    const store = new Map<string, string>();
    const classes = new Set<string>();
    const doc = {
      documentElement: {
        dataset: { theme: "", density: "" },
        classList: {
          toggle: (token: string, force?: boolean) => {
            if (force) classes.add(token);
            else classes.delete(token);
          },
        },
      },
    };
    cleanups.push(stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    }));
    cleanups.push(stubGlobal("document", doc));

    expect(readInitialMode()).toBe("dark");
    expect(readInitialDensity()).toBe("comfortable");

    applyThemeDom("high-contrast", "compact");
    expect(doc.documentElement.dataset.theme).toBe("high-contrast");
    expect(doc.documentElement.dataset.density).toBe("compact");
    expect(classes.has("high-contrast")).toBe(true);
    expect(classes.has("dark")).toBe(false);
    expect(readInitialMode()).toBe("high-contrast");
    expect(readInitialDensity()).toBe("compact");
  });
});

describe("ui/focusTiles & ui/lib/snapshotDiff", () => {
  it("builds focus tiles without false attention on null snapshot and flags active issues", () => {
    const emptyTiles = buildTiles(null);
    expect(emptyTiles).toHaveLength(8);
    expect(emptyTiles[0]!.value).toBe("idle");
    expect(emptyTiles[0]!.attention).toBe(false);

    const liveTiles = buildTiles(makeSnapshot());
    const byLabel = new Map(liveTiles.map((t) => [t.label, t]));
    expect(byLabel.get("Next action")?.attention).toBe(true);
    expect(byLabel.get("Service health")?.value).toBe("1/2");
    expect(byLabel.get("Service health")?.attention).toBe(true);
    expect(byLabel.get("Blocked tasks")?.value).toBe(2);
    expect(byLabel.get("Stale leases")?.attention).toBe(true);
    expect(byLabel.get("Proofs")?.value).toBe(0);
  });

  it("diffs initial, unchanged, and mutated snapshots accurately", () => {
    const base = makeSnapshot();
    const first = diffSnapshot(null, base);
    expect(first.isEmpty).toBe(false);
    expect(first.addedTaskCodes.has("T01")).toBe(true);

    const same = diffSnapshot(base, makeSnapshot());
    expect(same.isEmpty).toBe(true);

    const mutated = makeSnapshot({
      plans: [
        {
          ...base.plans[0]!,
          tasks: [{ ...base.plans[0]!.tasks[0]!, status: "in_progress", attempts: 1 }],
        },
      ],
      leases: [
        {
          taskUrn: "urn:mw:work:org/repo:p1:W0/T01",
          agentRuntime: "cli",
          sessionId: "s1",
          modelTier: "fast",
          acquiredAt: "2026-12-09T10:00:00.000Z",
          expiresAt: "2026-12-09T10:15:00.000Z",
          renewedAt: "2026-12-09T10:00:00.000Z",
        },
      ],
      proofs: [
        {
          envelope_sha256: "a".repeat(64),
          task_code: "T01",
          plan_id: "p1",
          recorded_at: "2026-12-09T10:01:00.000Z",
        },
      ],
    });
    const diff = diffSnapshot(base, mutated);
    expect(diff.isEmpty).toBe(false);
    expect(diff.changedTaskCodes.has("T01")).toBe(true);
    expect(diff.changedLeaseUrns.has("urn:mw:work:org/repo:p1:W0/T01")).toBe(true);
    expect(diff.changedProofIds.has("p1:T01")).toBe(true);
  });
});
