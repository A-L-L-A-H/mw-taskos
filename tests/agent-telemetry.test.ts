import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  BUILTIN_AGENT_ADAPTERS,
  collectAgentTelemetry,
  correlateHeartbeatAndLeaseSessions,
  parseModelFromCommandLine,
  parseProjectFromCommandLine,
  readAgentModelHint,
  readAgentProjectHint,
  type AgentEcosystemEntry,
  type AgentSessionTelemetry,
} from "../src/swarm/agent-ecosystem.js";
import type { HeartbeatRecord } from "../src/cli-ops.js";
import type { ActiveLease } from "../src/runner/lease-manager.js";

describe("universal coding agent telemetry", () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), "taskos-telemetry-"));
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
  });

  it("includes built-in adapters for qoder, workbuddy, magpie, t3code, trae, kimi, claude, codex, and gemini", () => {
    const ids = new Set(BUILTIN_AGENT_ADAPTERS.map((a) => a.id));
    for (const expected of [
      "qoder",
      "workbuddy",
      "magpie",
      "t3code",
      "trae",
      "kimi",
      "claude",
      "codex",
      "gemini",
      "vscode",
    ]) {
      expect(ids.has(expected)).toBe(true);
    }
  });

  it("parses model and project names from Windows and POSIX CLI command lines", () => {
    expect(parseModelFromCommandLine('claude --model claude-sonnet-4-5 --cwd "z:\\repo\\mw-taskos"')).toBe(
      "claude-sonnet-4-5"
    );
    expect(parseModelFromCommandLine("codex --model=gpt-5.1-codex -p work")).toBe("gpt-5.1-codex");
    expect(parseModelFromCommandLine("opencode -m 'gemini-2.5-pro'")).toBe("gemini-2.5-pro");

    expect(
      parseProjectFromCommandLine('qoder.exe "z:\\repo\\mw-taskos\\src\\cli.ts"', ["mw-taskos"])
    ).toEqual({
      projectName: "mw-taskos",
      projectPath: "z:\\repo\\mw-taskos",
    });

    expect(parseProjectFromCommandLine("claude --repo /home/dev/projects/my-app")).toEqual({
      projectName: "my-app",
      projectPath: "/home/dev/projects/my-app",
    });
  });

  it("reads model hints safely from local config files", () => {
    mkdirSync(join(homeDir, ".claude"), { recursive: true });
    writeFileSync(join(homeDir, ".claude", "settings.json"), JSON.stringify({ model: "claude-opus-4" }), "utf8");

    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    writeFileSync(join(homeDir, ".codex", "config.toml"), 'model = "gpt-5.2-codex"\n', "utf8");

    expect(readAgentModelHint("claude", homeDir)).toBe("claude-opus-4");
    expect(readAgentModelHint("codex", homeDir)).toBe("gpt-5.2-codex");
    expect(readAgentModelHint("magpie", homeDir)).toBeTruthy();
  });

  it("reads project hints from IDE storage.json, .claude.json, and .codex/history.jsonl", () => {
    const appData = join(homeDir, "AppData");
    const qoderStorage = join(appData, "Qoder", "User", "globalStorage");
    mkdirSync(qoderStorage, { recursive: true });
    writeFileSync(
      join(qoderStorage, "storage.json"),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: "file:///z:/repo/mw-taskos" }] } }),
      "utf8"
    );

    writeFileSync(
      join(homeDir, ".claude.json"),
      JSON.stringify({ projects: { "z:\\repo\\mw-design": {} } }),
      "utf8"
    );

    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    writeFileSync(
      join(homeDir, ".codex", "history.jsonl"),
      JSON.stringify({ cwd: "z:\\repo\\agent-observability", ts: 1733000000 }) + "\n",
      "utf8"
    );

    expect(readAgentProjectHint("qoder", homeDir, appData).projectName).toBe("mw-taskos");
    expect(readAgentProjectHint("claude", homeDir, appData).projectName).toBe("mw-design");
    expect(readAgentProjectHint("codex", homeDir, appData).projectName).toBe("agent-observability");
  });

  it("correlates heartbeats + leases and enriches & sorts ecosystem entries (Live -> Installed -> Absent)", async () => {
    const heartbeats: HeartbeatRecord[] = [
      {
        heartbeat_id: "hb-1",
        agent_runtime: "qoder",
        session_id: "sess-qoder-1",
        task_urn: "urn:mw:work:org/repo:plan:W1/T01",
        status: "working",
        note: "editing UI",
        model_tier: "standard",
        recorded_at: "2026-12-01T12:00:00.000Z",
      },
    ];
    const leases: ActiveLease[] = [
      {
        taskUrn: "urn:mw:work:org/repo:plan:W1/T02",
        agentRuntime: "workbuddy",
        sessionId: "sess-wb-2",
        modelTier: "deep",
        acquiredAt: "2026-12-01T11:55:00.000Z",
        expiresAt: "2026-12-01T12:25:00.000Z",
        renewedAt: "2026-12-01T11:59:00.000Z",
      },
    ];

    const correlated = correlateHeartbeatAndLeaseSessions({
      heartbeats,
      leases,
      adapters: BUILTIN_AGENT_ADAPTERS,
      repoRoot: "z:\\repo\\mw-taskos",
    });
    expect(correlated).toHaveLength(2);
    expect(correlated[0]?.agentId).toBe("qoder");
    expect(correlated[0]?.taskCode).toBe("T01");
    expect(correlated[1]?.agentId).toBe("workbuddy");
    expect(correlated[1]?.projectName).toBe("mw-taskos");

    const ecosystem: AgentEcosystemEntry[] = [
      {
        id: "t3code",
        name: "T3 Code",
        category: "ide",
        installed: false,
        running: false,
        processCount: 0,
        skillSynced: false,
        steeringSynced: false,
        mcpConfigured: false,
        homePaths: [],
      },
      {
        id: "magpie",
        name: "Magpie AI",
        category: "orchestrator",
        installed: true,
        running: false,
        processCount: 0,
        skillSynced: false,
        steeringSynced: false,
        mcpConfigured: false,
        homePaths: [],
      },
      {
        id: "qoder",
        name: "Qoder",
        category: "ide",
        installed: true,
        running: false,
        processCount: 0,
        skillSynced: true,
        steeringSynced: false,
        mcpConfigured: false,
        homePaths: [],
      },
    ];

    const processSessions: AgentSessionTelemetry[] = [
      {
        id: "proc:qoder:9001",
        agentId: "qoder",
        agentName: "Qoder",
        category: "ide",
        sessionId: "pid-9001",
        status: "active",
        model: "claude-sonnet-4.5",
        projectName: "mw-taskos",
        pid: 9001,
        processCount: 3,
        source: "process",
        lastSeenAt: "2026-12-01T12:01:00.000Z",
      },
    ];

    const result = await collectAgentTelemetry({
      ecosystem,
      heartbeats,
      leases,
      repoRoot: "z:\\repo\\mw-taskos",
      home: homeDir,
      processSessions,
    });

    expect(result.sessions.length).toBe(3);
    expect(result.ecosystem.map((e) => e.id)).toEqual(["qoder", "magpie", "t3code"]);
    expect(result.ecosystem[0]?.running).toBe(true);
    expect(result.ecosystem[0]?.activeModel).toBe("standard");
    expect(result.ecosystem[0]?.activeProjects).toEqual(["mw-taskos"]);
    expect(result.ecosystem[1]?.activeModel).toBeTruthy();
  });
});
