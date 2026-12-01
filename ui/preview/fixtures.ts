import type {
  AgentSessionTelemetry,
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  ObservatoryTaskRow,
  ObservatoryTimelineEvent,
  SwarmMemberRow,
} from "../src/types";

let clock = Date.parse("2026-11-30T14:00:00.000Z");

/** Deterministic ISO timestamp so the preview renders identically on reload. */
function at(offsetSeconds: number): string {
  return new Date(clock + offsetSeconds * 1000).toISOString();
}

function task(
  code: string,
  waveId: string,
  title: string,
  overrides: Partial<ObservatoryTaskRow> = {},
): ObservatoryTaskRow {
  return {
    code,
    urn: `urn:mw:work:local/repo:observatory-live-visual-v1:${waveId}/${code}`,
    planId: "observatory-live-visual-v1",
    waveId,
    title,
    status: "todo",
    tier: "standard",
    risk: "R1",
    attempts: 0,
    ownerFiles: ["ui/src/components/example.tsx"],
    dependsOn: [],
    ready: false,
    kind: "task",
    deliveryStage: "local",
    ownerGlobs: [],
    invariants: [],
    doNot: [],
    verifyCommands: [{ cmd: "bunx vitest run tests/example.test.ts", expectedExitCode: 0 }],
    acceptanceCriteria: ["Behaviour is observable", "Gate exits 0"],
    depth: 0,
    onCriticalPath: false,
    ...overrides,
  };
}

const DONE: Partial<ObservatoryTaskRow> = {
  status: "done",
  deliveryStage: "verified_dev",
  attempts: 1,
  onCriticalPath: true,
};

export function buildTasks(): ObservatoryTaskRow[] {
  return [
    task("W0-01", "W0", "Repair the UI typecheck baseline", { ...DONE, depth: 0 }),
    task("W0-02", "W0", "Align Panel and PageHeader props", { ...DONE, depth: 1, dependsOn: ["W0-01"] }),
    task("W0-03", "W0", "Remove unsupported control sizes", { ...DONE, depth: 1, dependsOn: ["W0-01"] }),
    task("W1-01", "W1", "Introduce motion tokens", { ...DONE, depth: 2, dependsOn: ["W0-02"] }),
    task("W1-02", "W1", "Diff consecutive snapshots", { ...DONE, depth: 3, dependsOn: ["W1-01"] }),
    task("W1-03", "W1", "Pulse rows that changed", {
      status: "review",
      deliveryStage: "local",
      depth: 3,
      dependsOn: ["W1-02"],
      onCriticalPath: true,
    }),
    task("W2-01", "W2", "Stream delta frames from the server", {
      status: "in_progress",
      depth: 4,
      dependsOn: ["W1-02"],
      onCriticalPath: true,
    }),
    task("W2-02", "W2", "Apply deltas without a full repaint", {
      status: "blocked",
      depth: 5,
      dependsOn: ["W2-01"],
      attempts: 2,
    }),
    task("W2-03", "W2", "Add the four-lane flow board", {
      status: "in_progress",
      depth: 4,
      dependsOn: ["W1-02"],
      onCriticalPath: true,
    }),
    task("W3-01", "W3", "Zoom and critical-path highlight on the DAG", {
      status: "ready",
      ready: true,
      depth: 6,
      dependsOn: ["W2-03"],
    }),
    task("W3-02", "W3", "Animate proof seal links", {
      status: "ready",
      ready: true,
      depth: 6,
      dependsOn: ["W1-03"],
    }),
    task("W3-03", "W3", "Heartbeat freshness on swarm cards", {
      status: "ready",
      ready: true,
      depth: 6,
      dependsOn: ["W1-01"],
    }),
  ];
}

export function buildPlan(): ObservatoryPlanSnapshot {
  const tasks = buildTasks();
  const done = tasks.filter((t) => t.status === "done").length;
  return {
    planId: "observatory-live-visual-v1",
    title: "Observatory Live Visual",
    total: tasks.length,
    done,
    blocked: tasks.filter((t) => t.status === "blocked").length,
    inProgress: tasks.filter((t) => t.status === "in_progress" || t.status === "review").length,
    pct: Math.round((done / tasks.length) * 100),
    frontier: tasks.filter((t) => t.ready).map((t) => t.code),
    waves: [
      { id: "W0", title: "Build Unblock", done: 3, total: 3 },
      { id: "W1", title: "Signal Layer", done: 2, total: 3 },
      { id: "W2", title: "Flow Layer", done: 0, total: 3 },
      { id: "W3", title: "Depth Layer", done: 0, total: 3 },
    ],
    tasks,
  };
}

export function buildDag(tasks: readonly ObservatoryTaskRow[]): DagNodeSnapshot[] {
  return tasks.map((t) => ({
    code: t.code,
    urn: t.urn,
    title: t.title,
    state:
      t.status === "done"
        ? "done"
        : t.status === "in_progress" || t.status === "review"
          ? "active"
          : t.status === "blocked"
            ? "blocked"
            : t.ready
              ? "ready"
              : "skipped",
    depth: t.depth,
    dependsOn: t.dependsOn,
    ownerFiles: t.ownerFiles,
    onCriticalPath: t.onCriticalPath,
    priority: t.risk,
    waveOrder: Number(t.waveId.slice(1)),
  }));
}

export function buildTimeline(): ObservatoryTimelineEvent[] {
  return [
    { id: "e1", kind: "proof", at: at(0), label: "W1-02 sealed", detail: "envelope 81797981…", taskCode: "W1-02" },
    {
      id: "e2",
      kind: "lease",
      at: at(-14),
      label: "W2-01 claimed",
      detail: "session obs-visual-01",
      taskCode: "W2-01",
    },
    {
      id: "e3",
      kind: "heartbeat",
      at: at(-31),
      label: "claude-code alive",
      detail: "3 s ago · working",
      taskCode: "W2-01",
    },
    { id: "e4", kind: "artifact", at: at(-52), label: "ui/dist rebuilt", detail: "1.64 s · 412 kB", taskCode: "W0-01" },
    { id: "e5", kind: "proof", at: at(-77), label: "W1-01 sealed", detail: "envelope 2d77e0ae…", taskCode: "W1-01" },
    { id: "e6", kind: "lease", at: at(-96), label: "W2-02 blocked", detail: "SCOPE_VIOLATION ×2", taskCode: "W2-02" },
  ];
}

export function buildSwarmMembers(): SwarmMemberRow[] {
  const member = (
    name: string,
    role: string,
    runtime: string,
    state: string,
    ageSeconds: number,
    taskCode: string,
  ): SwarmMemberRow => ({
    name,
    swarm_id: "swarm-obs-01",
    role,
    runtime,
    model: "sonnet-4.5",
    model_tier: "standard",
    state,
    workspace_mode: "worktree",
    workspace_path: `/worktrees/${name}`,
    task_code: taskCode,
    task_urn: `urn:mw:work:local/repo:observatory-live-visual-v1:W2/${taskCode}`,
    pid: 41200,
    last_read_seq: 88,
    last_post_seq: 41,
    last_active_at: at(-ageSeconds),
  });

  return [
    member("architect", "planner", "claude-code", "working", 12, "W2-01"),
    member("builder", "implementer", "codex", "working", 48, "W2-03"),
    member("prover", "verifier", "gemini", "waiting", 140, "W1-03"),
    member("scribe", "documenter", "aider", "waiting", 420, "W3-02"),
    member("scout", "researcher", "opencode", "errored", 980, "W2-02"),
    member("sentinel", "monitor", "rocksoul", "killed", 2400, "W0-01"),
  ];
}

export function buildAgentSessions(): AgentSessionTelemetry[] {
  return [
    {
      id: "proc:qoder:18420",
      agentId: "qoder",
      agentName: "Qoder",
      category: "ide",
      sessionId: "pid-18420",
      status: "working",
      model: "claude-sonnet-4.5",
      projectName: "mw-taskos",
      projectPath: "z:\\repo\\mw-taskos",
      pid: 18420,
      processCount: 4,
      source: "process",
      lastSeenAt: at(-8),
    },
    {
      id: "proc:workbuddy:21904",
      agentId: "workbuddy",
      agentName: "WorkBuddy AI",
      category: "ide",
      sessionId: "pid-21904",
      status: "active",
      model: "gpt-5.1-codex",
      projectName: "mw-design",
      projectPath: "z:\\repo\\mw-design",
      pid: 21904,
      processCount: 3,
      source: "process",
      lastSeenAt: at(-16),
    },
    {
      id: "hb:magpie::magpie-3425",
      agentId: "magpie",
      agentName: "Magpie AI",
      category: "orchestrator",
      sessionId: "magpie-3425",
      status: "working",
      model: "group/never-stuck",
      projectName: "mw-taskos",
      taskCode: "W2-01",
      source: "heartbeat",
      lastSeenAt: at(-4),
    },
    {
      id: "proc:t3code:30112",
      agentId: "t3code",
      agentName: "T3 Code",
      category: "ide",
      sessionId: "pid-30112",
      status: "active",
      model: "gemini-2.5-pro",
      projectName: "agent-observability",
      pid: 30112,
      processCount: 2,
      source: "process",
      lastSeenAt: at(-29),
    },
    {
      id: "hb:claude::sess-claude-01",
      agentId: "claude",
      agentName: "Claude Code",
      category: "cli",
      sessionId: "sess-claude-01",
      status: "working",
      model: "claude-opus-4",
      projectName: "mw-taskos",
      taskCode: "W2-03",
      source: "heartbeat",
      lastSeenAt: at(-11),
    },
    {
      id: "proc:gemini:14200",
      agentId: "gemini",
      agentName: "Gemini / Antigravity",
      category: "ide",
      sessionId: "pid-14200",
      status: "active",
      model: "gemini-3-pro",
      projectName: "mw-taskos",
      pid: 14200,
      processCount: 5,
      source: "process",
      lastSeenAt: at(-2),
    },
  ];
}
