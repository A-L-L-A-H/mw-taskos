import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BUILTIN_AGENT_ADAPTERS } from "../src/swarm/builtin-adapters.js";
import {
  autoDiscoverHomeAdapters,
  discoverDynamicAgentAdapters,
  matchesProcessNeedle,
  resolveProcessRoots,
} from "../src/swarm/detector.js";
import {
  collectAgentTelemetry,
  findMatchingAdapter,
  inspectRunningAgentProcesses,
  parsePosixPsOutput,
  parseProjectFromCommandLine,
  probeOllamaLoadedModel,
  readAgentModelHint,
  readAgentProjectHint,
  redactCommandLineSecrets,
  type RawProcessEntry,
} from "../src/swarm/agent-telemetry.js";
import {
  extractAntigravityLanguageServerPorts,
  LOOPBACK_SERVICES,
  probeAntigravityLanguageServers,
  probeLocalServices,
} from "../src/server/discovery-services.js";
import type { AgentEcosystemEntry } from "../src/swarm/ecosystem-types.js";

describe("W3.05 Agent Discovery & Process Telemetry Accuracy", () => {
  let tempHome: string;

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "taskos-w3-discovery-"));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(tempHome, { recursive: true, force: true });
  });

  it("splits antigravity IDE from gemini CLI while keeping backward-compatible gemini adapter", () => {
    const antigravity = BUILTIN_AGENT_ADAPTERS.find((a) => a.id === "antigravity");
    const gemini = BUILTIN_AGENT_ADAPTERS.find((a) => a.id === "gemini");

    expect(antigravity).toBeDefined();
    expect(antigravity?.category).toBe("ide");
    expect(antigravity?.detectRelPaths).toContain(".gemini/antigravity");

    expect(gemini).toBeDefined();
    expect(gemini?.category).toBe("cli");
    expect(gemini?.detectRelPaths).toContain(".gemini/settings.json");

    mkdirSync(join(tempHome, ".gemini"), { recursive: true });
    writeFileSync(
      join(tempHome, ".gemini", "settings.json"),
      JSON.stringify({ model: "gemini-2.5-pro" }),
      "utf8"
    );
    expect(readAgentModelHint("gemini", tempHome)).toBe("gemini-2.5-pro");
    expect(readAgentModelHint("antigravity", tempHome)).toBe("gemini-2.5-pro");
  });

  it("extracts and probes Antigravity LanguageServer ports and vLLM :8000/v1/models", async () => {
    const vllmSvc = LOOPBACK_SERVICES.find((s) => s.id === "vllm");
    expect(vllmSvc).toEqual({ id: "vllm", name: "vLLM Server", port: 8000, path: "/v1/models" });
    expect(BUILTIN_AGENT_ADAPTERS.some((a) => a.id === "vllm")).toBe(true);

    const ports = extractAntigravityLanguageServerPorts([
      "language_server_windows_x64.exe --app_data_dir antigravity --extension_server_port 43211",
      "rust-analyzer --lsp_port 9999",
    ]);
    expect(ports).toEqual([43211]);

    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL) => {
        const url = String(input);
        if (url === "http://127.0.0.1:8000/v1/models" || url === "http://127.0.0.1:43211/healthz") {
          return Promise.resolve(new Response(JSON.stringify({ data: [{ id: "qwen2.5-coder" }] }), { status: 200 }));
        }
        return Promise.reject(new Error("ECONNREFUSED"));
      })
    );

    const lsProbes = await probeAntigravityLanguageServers([
      "language_server_windows_x64.exe --app_data_dir antigravity --extension_server_port 43211",
    ]);
    expect(lsProbes).toHaveLength(1);
    expect(lsProbes[0]?.online).toBe(true);
    expect(lsProbes[0]?.port).toBe(43211);

    const services = await probeLocalServices({
      antigravityCommandLines: [
        "language_server_windows_x64.exe --app_data_dir antigravity --extension_server_port 43211",
      ],
    });
    expect(services.find((s) => s.id === "vllm")?.online).toBe(true);
    expect(services.find((s) => s.id === "antigravity-ls")?.online).toBe(true);
  });

  it("autoDiscoverHomeAdapters inspects rules/, mcp.json, and settings/mcp.json", () => {
    mkdirSync(join(tempHome, ".alpha-agent", "rules"), { recursive: true });
    mkdirSync(join(tempHome, ".beta-agent"), { recursive: true });
    writeFileSync(join(tempHome, ".beta-agent", "mcp.json"), "{}", "utf8");
    mkdirSync(join(tempHome, ".gamma-agent", "settings"), { recursive: true });
    writeFileSync(join(tempHome, ".gamma-agent", "settings", "mcp.json"), "{}", "utf8");

    const discovered = autoDiscoverHomeAdapters(tempHome, new Set());
    const byId = new Map(discovered.map((d) => [d.id, d]));

    expect(byId.get("alpha-agent")?.steeringRelPath).toBe(".alpha-agent/rules/plan-taskos.md");
    expect(byId.get("beta-agent")?.mcpConfigRelPath).toBe(".beta-agent/mcp.json");
    expect(byId.get("gamma-agent")?.mcpConfigRelPath).toBe(".gamma-agent/settings/mcp.json");

    const all = discoverDynamicAgentAdapters(tempHome, BUILTIN_AGENT_ADAPTERS);
    expect(all.some((a) => a.id === "alpha-agent")).toBe(true);
  });

  it("uses strict word-boundary cmdline matching with zero false positives", () => {
    expect(matchesProcessNeedle("C:\\Projects\\my-cursor-notes\\index.js", "cursor")).toBe(false);
    expect(matchesProcessNeedle("C:\\Projects\\cursor-notes\\index.js", "cursor")).toBe(false);
    expect(matchesProcessNeedle("C:\\Program Files\\cursor\\Cursor.exe", "cursor")).toBe(true);

    const falsePositiveNode: RawProcessEntry = {
      pid: 101,
      name: "node.exe",
      commandLine: 'node.exe "C:\\Projects\\my-cursor-notes\\index.js"',
    };
    const falsePositiveNotepad: RawProcessEntry = {
      pid: 102,
      name: "notepad.exe",
      commandLine: 'notepad.exe "C:\\Projects\\cursor\\notes.txt"',
    };
    const realCursor: RawProcessEntry = {
      pid: 103,
      name: "Cursor.exe",
      commandLine: '"C:\\Users\\dev\\AppData\\Local\\Programs\\cursor\\Cursor.exe" "Z:\\RZ\\repository\\mw-taskos"',
    };
    const realAntigravityLs: RawProcessEntry = {
      pid: 104,
      name: "language_server_windows_x64.exe",
      commandLine:
        "language_server_windows_x64.exe --app_data_dir antigravity --extension_server_port 43211",
    };

    expect(findMatchingAdapter(falsePositiveNode, BUILTIN_AGENT_ADAPTERS)).toBeUndefined();
    expect(findMatchingAdapter(falsePositiveNotepad, BUILTIN_AGENT_ADAPTERS)).toBeUndefined();
    expect(findMatchingAdapter(realCursor, BUILTIN_AGENT_ADAPTERS)?.id).toBe("cursor");
    expect(findMatchingAdapter(realAntigravityLs, BUILTIN_AGENT_ADAPTERS)?.id).toBe("antigravity");
  });

  it("enforces parent.processStartTime <= child.processStartTime for Electron PID grouping", async () => {
    const roots = resolveProcessRoots([
      { pid: 100, ppid: 1, processStartTime: "2026-12-06T10:00:00.000Z" },
      { pid: 101, ppid: 100, processStartTime: "2026-12-06T10:00:05.000Z" },
      // Recycled OS PID: pid 200 started BEFORE ppid 100 (or pid 300 started AFTER 201)
      { pid: 300, ppid: 1, processStartTime: "2026-12-06T12:00:00.000Z" },
      { pid: 201, ppid: 300, processStartTime: "2026-12-06T09:00:00.000Z" },
    ]);

    expect(roots.get(100)).toBe(100);
    expect(roots.get(101)).toBe(100);
    expect(roots.get(201)).toBe(201); // NOT grouped under recycled PID 300

    const sessions = await inspectRunningAgentProcesses(BUILTIN_AGENT_ADAPTERS, [], {
      processes: [
        {
          pid: 100,
          ppid: 1,
          processStartTime: "2026-12-06T10:00:00.000Z",
          name: "Cursor.exe",
          commandLine: 'Cursor.exe "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos"',
        },
        {
          pid: 101,
          ppid: 100,
          processStartTime: "2026-12-06T10:00:05.000Z",
          name: "Cursor.exe",
          commandLine: "Cursor.exe --type=renderer",
        },
        {
          pid: 300,
          ppid: 1,
          processStartTime: "2026-12-06T12:00:00.000Z",
          name: "Cursor.exe",
          commandLine: 'Cursor.exe "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-moonwitness"',
        },
        {
          pid: 201,
          ppid: 300,
          processStartTime: "2026-12-06T09:00:00.000Z",
          name: "Cursor.exe",
          commandLine: 'Cursor.exe "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-design"',
        },
      ],
      resolveCwd: () => Promise.resolve(undefined),
    });

    expect(sessions).toHaveLength(3);
    const root100 = sessions.find((s) => s.pid === 100);
    expect(root100?.processCount).toBe(2);
    expect(sessions.find((s) => s.pid === 300)?.processCount).toBe(1);
    expect(sessions.find((s) => s.pid === 201)?.processCount).toBe(1);
  });

  it("does not collapse parallel multi-PID sessions on the same project and extracts Z:\\RZ\\repository paths", async () => {
    const extracted = parseProjectFromCommandLine(
      'claude.exe "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos\\src\\cli.ts"'
    );
    expect(extracted).toEqual({
      projectName: "mw-taskos",
      projectPath: "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos",
    });

    const parsedPs = parsePosixPsOutput(
      "  4120     1 Sun Dec  6 14:10:00 2026 claude claude --model claude-sonnet-4-5 /srv/code/mw-taskos\n"
    );
    expect(parsedPs).toHaveLength(1);
    expect(parsedPs[0]?.pid).toBe(4120);
    expect(parsedPs[0]?.ppid).toBe(1);
    expect(parsedPs[0]?.processStartTime).toMatch(/^2026-12-06T/);

    const parallelProcs = await inspectRunningAgentProcesses(BUILTIN_AGENT_ADAPTERS, [], {
      processes: [
        {
          pid: 5001,
          ppid: 1,
          processStartTime: "2026-12-06T14:00:00.000Z",
          name: "claude.exe",
          commandLine: 'claude.exe --model claude-sonnet-4-5 "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos"',
        },
        {
          pid: 5002,
          ppid: 1,
          processStartTime: "2026-12-06T14:01:00.000Z",
          name: "claude.exe",
          commandLine: 'claude.exe --model claude-opus-4 "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos"',
        },
      ],
      resolveCwd: (pid) => Promise.resolve(pid === 5001 ? "/tmp/w1" : "/tmp/w2"),
    });

    expect(parallelProcs).toHaveLength(2);
    expect(parallelProcs.map((s) => s.pid).sort()).toEqual([5001, 5002]);
    expect(parallelProcs[0]?.projectName).toBe("mw-taskos");
    expect(parallelProcs[1]?.projectName).toBe("mw-taskos");

    const ecosystem: AgentEcosystemEntry[] = [
      {
        id: "claude",
        name: "Claude Code",
        category: "cli",
        installed: true,
        running: false,
        processCount: 0,
        skillSynced: true,
        steeringSynced: false,
        mcpConfigured: false,
        homePaths: [],
      },
    ];

    const telemetry = await collectAgentTelemetry({
      ecosystem,
      heartbeats: [],
      leases: [],
      repoRoot: "Z:\\RZ\\repository\\ecosystem\\A-L-L-A-H\\mw-taskos",
      home: tempHome,
      processSessions: parallelProcs,
    });
    expect(telemetry.sessions).toHaveLength(2);
    expect(telemetry.ecosystem[0]?.activeSessions).toHaveLength(2);
  });

  it("expands model & project hints for cursor, kiro, aider, windsurf, cline, copilot, ollama, hermes, rocksoul, subject-agent", async () => {
    const appData = join(tempHome, "AppData");

    mkdirSync(join(tempHome, ".cursor"), { recursive: true });
    writeFileSync(join(tempHome, ".cursor", "cli-config.json"), JSON.stringify({ model: "gpt-5" }), "utf8");
    mkdirSync(join(appData, "Cursor", "User", "globalStorage"), { recursive: true });
    writeFileSync(
      join(appData, "Cursor", "User", "globalStorage", "storage.json"),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: "file:///z:/RZ/repository/proj-cursor" }] } }),
      "utf8"
    );

    mkdirSync(join(tempHome, ".kiro", "settings"), { recursive: true });
    writeFileSync(join(tempHome, ".kiro", "settings", "cli.json"), JSON.stringify({ model: "kiro-pro" }), "utf8");
    mkdirSync(join(appData, "Kiro", "User", "globalStorage"), { recursive: true });
    writeFileSync(
      join(appData, "Kiro", "User", "globalStorage", "storage.json"),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: "file:///z:/RZ/repository/proj-kiro" }] } }),
      "utf8"
    );

    writeFileSync(join(tempHome, ".aider.conf.yml"), "model: deepseek/deepseek-chat\n", "utf8");
    mkdirSync(join(tempHome, ".aider"), { recursive: true });
    writeFileSync(
      join(tempHome, ".aider", "history.jsonl"),
      JSON.stringify({ cwd: "Z:\\RZ\\repository\\proj-aider" }) + "\n",
      "utf8"
    );

    mkdirSync(join(tempHome, ".codeium", "windsurf"), { recursive: true });
    writeFileSync(
      join(tempHome, ".codeium", "windsurf", "settings.json"),
      JSON.stringify({ model: "windsurf-cascade" }),
      "utf8"
    );
    mkdirSync(join(appData, "Windsurf", "User", "globalStorage"), { recursive: true });
    writeFileSync(
      join(appData, "Windsurf", "User", "globalStorage", "storage.json"),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: "file:///z:/RZ/repository/proj-windsurf" }] } }),
      "utf8"
    );

    mkdirSync(join(tempHome, ".cline"), { recursive: true });
    writeFileSync(join(tempHome, ".cline", "settings.json"), JSON.stringify({ apiModelId: "claude-3-7" }), "utf8");
    mkdirSync(join(appData, "Code", "User", "globalStorage"), { recursive: true });
    writeFileSync(
      join(appData, "Code", "User", "globalStorage", "storage.json"),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: "file:///z:/RZ/repository/proj-vscode" }] } }),
      "utf8"
    );

    mkdirSync(join(tempHome, ".copilot"), { recursive: true });
    writeFileSync(join(tempHome, ".copilot", "config.json"), JSON.stringify({ model: "gpt-4.1" }), "utf8");

    mkdirSync(join(tempHome, ".hermes"), { recursive: true });
    writeFileSync(join(tempHome, ".hermes", "config.yaml"), "model: hermes-3-70b\n", "utf8");
    writeFileSync(
      join(tempHome, ".hermes", "history.jsonl"),
      JSON.stringify({ cwd: "Z:\\RZ\\repository\\proj-hermes" }) + "\n",
      "utf8"
    );

    mkdirSync(join(tempHome, ".rocksoul"), { recursive: true });
    writeFileSync(join(tempHome, ".rocksoul", "config.json"), JSON.stringify({ model: "rocksoul-r1" }), "utf8");
    writeFileSync(
      join(tempHome, ".rocksoul", "state.json"),
      JSON.stringify({ cwd: "Z:\\RZ\\repository\\proj-rocksoul" }),
      "utf8"
    );

    mkdirSync(join(tempHome, ".thesubject"), { recursive: true });
    writeFileSync(join(tempHome, ".thesubject", "settings.json"), JSON.stringify({ model: "subject-deep" }), "utf8");
    writeFileSync(
      join(tempHome, ".thesubject", "history.jsonl"),
      JSON.stringify({ cwd: "Z:\\RZ\\repository\\proj-subject" }) + "\n",
      "utf8"
    );

    expect(readAgentModelHint("cursor", tempHome)).toBe("gpt-5");
    expect(readAgentProjectHint("cursor", tempHome, appData).projectName).toBe("proj-cursor");
    expect(readAgentModelHint("kiro", tempHome)).toBe("kiro-pro");
    expect(readAgentProjectHint("kiro", tempHome, appData).projectName).toBe("proj-kiro");
    expect(readAgentModelHint("aider", tempHome)).toBe("deepseek/deepseek-chat");
    expect(readAgentProjectHint("aider", tempHome, appData).projectName).toBe("proj-aider");
    expect(readAgentModelHint("windsurf", tempHome)).toBe("windsurf-cascade");
    expect(readAgentProjectHint("windsurf", tempHome, appData).projectName).toBe("proj-windsurf");
    expect(readAgentModelHint("cline", tempHome)).toBe("claude-3-7");
    expect(readAgentProjectHint("cline", tempHome, appData).projectName).toBe("proj-vscode");
    expect(readAgentModelHint("copilot", tempHome)).toBe("gpt-4.1");
    expect(readAgentProjectHint("copilot", tempHome, appData).projectName).toBe("proj-vscode");
    expect(readAgentModelHint("hermes", tempHome)).toBe("hermes-3-70b");
    expect(readAgentProjectHint("hermes", tempHome, appData).projectName).toBe("proj-hermes");
    expect(readAgentModelHint("rocksoul", tempHome)).toBe("rocksoul-r1");
    expect(readAgentProjectHint("rocksoul", tempHome, appData).projectName).toBe("proj-rocksoul");
    expect(readAgentModelHint("subject-agent", tempHome)).toBe("subject-deep");
    expect(readAgentProjectHint("subject-agent", tempHome, appData).projectName).toBe("proj-subject");

    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL) => {
        if (String(input).endsWith("/api/ps")) {
          return Promise.resolve(new Response(JSON.stringify({ models: [{ name: "qwen3:32b" }] }), { status: 200 }));
        }
        return Promise.reject(new Error("unexpected url"));
      })
    );
    expect(await probeOllamaLoadedModel()).toBe("qwen3:32b");
  });

  it("redacts sk-, --api-key, Bearer, and KEY= secrets from exposed commandLine summaries", async () => {
    const raw =
      'aider --api-key sk-proj-secret123456 --model gpt-4o -H "Authorization: Bearer tok_super_secret" OPENAI_API_KEY=sk-another9999 KEY=myval';
    const scrubbed = redactCommandLineSecrets(raw);
    expect(scrubbed).not.toContain("sk-proj-secret123456");
    expect(scrubbed).not.toContain("tok_super_secret");
    expect(scrubbed).not.toContain("sk-another9999");
    expect(scrubbed).not.toContain("myval");
    expect(scrubbed).toContain("[REDACTED]");

    const sessions = await inspectRunningAgentProcesses(BUILTIN_AGENT_ADAPTERS, [], {
      processes: [
        {
          pid: 6010,
          name: "aider",
          commandLine: raw,
        },
      ],
      resolveCwd: () => Promise.resolve(undefined),
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.commandLine).not.toContain("sk-proj-secret123456");
    expect(sessions[0]?.commandLine).not.toContain("tok_super_secret");
    expect(sessions[0]?.commandLine).not.toContain("myval");
  });
});
