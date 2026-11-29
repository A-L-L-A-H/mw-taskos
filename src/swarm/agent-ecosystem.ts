/**
 * Vendor-Agnostic Agent Ecosystem Scanner & Universal Skill / Steering Sync.
 * Automatically discovers BOTH declarative coding-agent conventions AND any `~/.<agent>`
 * directory carrying `skills/`, `steering/`, `rules/`, or `settings/mcp.json` — ZERO
 * vendor lock-in! Also loads optional user overrides from `~/.plan-taskos/adapters.json`.
 */

import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface DetectedProcessAgent {
  readonly id: string;
  readonly name: string;
  readonly processCount: number;
}

export interface AgentEcosystemEntry {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly installed: boolean;
  readonly running: boolean;
  readonly processCount: number;
  readonly skillSynced: boolean;
  readonly steeringSynced: boolean;
  readonly mcpConfigured: boolean;
  readonly homePaths: readonly string[];
}

export interface AgentAdapterSpec {
  readonly id: string;
  readonly name: string;
  readonly category: "ide" | "cli" | "orchestrator";
  readonly processNeedles: readonly string[];
  readonly detectRelPaths: readonly string[];
  readonly skillRelPath?: string;
  readonly steeringRelPath?: string;
  readonly mcpConfigRelPath?: string;
  readonly universalStandard?: boolean;
}

function appDataMatches(sub: string): string[] {
  const out: string[] = [];
  if (process.env.APPDATA) out.push(join(process.env.APPDATA, sub));
  if (process.env.LOCALAPPDATA) out.push(join(process.env.LOCALAPPDATA, sub));
  return out;
}

export const BUILTIN_AGENT_ADAPTERS: readonly AgentAdapterSpec[] = [
  {
    id: "agents-std",
    name: "Open Agent Skills (~/.agents)",
    category: "orchestrator",
    processNeedles: [],
    detectRelPaths: [".agents"],
    skillRelPath: ".agents/skills/plan-taskos",
    universalStandard: true,
  },
  {
    id: "gemini",
    name: "Gemini / Antigravity",
    category: "ide",
    processNeedles: ["antigravity", "gemini"],
    detectRelPaths: [".gemini"],
    skillRelPath: ".gemini/config/skills/plan-taskos",
    universalStandard: true,
  },
  {
    id: "claude",
    name: "Claude Code",
    category: "cli",
    processNeedles: ["claude"],
    detectRelPaths: [".claude", ".claude.json"],
    skillRelPath: ".claude/skills/plan-taskos",
  },
  {
    id: "codex",
    name: "Codex CLI",
    category: "cli",
    processNeedles: ["codex"],
    detectRelPaths: [".codex"],
    skillRelPath: ".codex/skills/plan-taskos",
  },
  {
    id: "kiro",
    name: "Kiro / xKiro / KiroCrew",
    category: "ide",
    processNeedles: ["xkiro", "kiro", "kiro-cli", "kirocrew"],
    detectRelPaths: [".kiro", ".xkiro", ".kirocrew.breadcrumb"],
    skillRelPath: ".kiro/skills/plan-taskos",
    steeringRelPath: ".kiro/steering/plan-taskos.md",
    mcpConfigRelPath: ".kiro/settings/mcp.json",
  },
  {
    id: "xkcode",
    name: "xKCode",
    category: "ide",
    processNeedles: ["xkcode", "zcode"],
    detectRelPaths: [".xkcode"],
    skillRelPath: ".xkcode/cli/skills/plan-taskos",
    steeringRelPath: ".xkcode/cli/plan-taskos.md",
  },
  {
    id: "opencode",
    name: "OpenCode",
    category: "cli",
    processNeedles: ["opencode"],
    detectRelPaths: [".config/opencode"],
    skillRelPath: ".agents/skills/plan-taskos",
  },
  {
    id: "cursor",
    name: "Cursor",
    category: "ide",
    processNeedles: ["cursor"],
    detectRelPaths: [".cursor", ".cursorrules"],
    steeringRelPath: ".cursor/rules/plan-taskos.mdc",
  },
  {
    id: "qoder",
    name: "Qoder",
    category: "ide",
    processNeedles: ["qoder"],
    detectRelPaths: [".qoder"],
    skillRelPath: ".qoder/skills/plan-taskos",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    category: "ide",
    processNeedles: ["windsurf"],
    detectRelPaths: [".codeium/windsurf"],
    steeringRelPath: ".codeium/windsurf/memories/plan-taskos.md",
  },
  {
    id: "cline",
    name: "Cline / Roo",
    category: "ide",
    processNeedles: ["cline", "roo"],
    detectRelPaths: [".cline", ".roo"],
  },
  {
    id: "codebuddy",
    name: "CodeBuddy / WorkBuddy",
    category: "ide",
    processNeedles: ["codebuddy", "workbuddy"],
    detectRelPaths: [".codebuddy", ".workbuddy"],
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    category: "cli",
    processNeedles: ["copilot"],
    detectRelPaths: [".copilot"],
  },
  {
    id: "aider",
    name: "Aider",
    category: "cli",
    processNeedles: ["aider"],
    detectRelPaths: [".aider.conf.yml"],
  },
  {
    id: "rocksoul",
    name: "RockSoul Agent",
    category: "orchestrator",
    processNeedles: ["rocksoul"],
    detectRelPaths: [".rocksoul"],
  },
  {
    id: "hermes",
    name: "Hermes Agent",
    category: "cli",
    processNeedles: ["hermes"],
    detectRelPaths: [".hermes"],
  },
  {
    id: "zed",
    name: "Zed",
    category: "ide",
    processNeedles: ["zed"],
    detectRelPaths: [],
  },
  {
    id: "ollama",
    name: "Ollama Runtime",
    category: "orchestrator",
    processNeedles: ["ollama"],
    detectRelPaths: [".ollama"],
  },
];

function discoverDynamicAgentAdapters(home: string, known: readonly AgentAdapterSpec[]): AgentAdapterSpec[] {
  const out = [...known];
  const knownRoots = new Set(
    known.flatMap((s) => s.detectRelPaths.map((p) => p.split("/")[0]?.toLowerCase() ?? ""))
  );

  // Merge optional user-defined agent adapters from ~/.plan-taskos/adapters.json.
  const customCfg = join(home, ".plan-taskos", "adapters.json");
  if (existsSync(customCfg)) {
    try {
      const parsed = JSON.parse(readFileSync(customCfg, "utf8")) as { agents?: AgentAdapterSpec[] };
      for (const a of parsed.agents ?? []) {
        if (a.id && a.name) out.push(a);
      }
    } catch {
      // Ignore invalid optional adapters file.
    }
  }

  // Dynamically discover any unknown `~/.<agent>` directory carrying `skills/` or `steering/`.
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(".")) continue;
      if (knownRoots.has(entry.name.toLowerCase())) continue;
      const base = join(home, entry.name);
      const hasSkills = existsSync(join(base, "skills"));
      const hasSteering = existsSync(join(base, "steering"));
      if (!hasSkills && !hasSteering) continue;
      const cleanId = entry.name.replace(/^\./, "").toLowerCase();
      out.push({
        id: cleanId,
        name: `${basename(base).replace(/^\./, "")} (Auto-Discovered)`,
        category: "cli",
        processNeedles: [cleanId],
        detectRelPaths: [entry.name],
        skillRelPath: hasSkills ? `${entry.name}/skills/plan-taskos` : undefined,
        steeringRelPath: hasSteering ? `${entry.name}/steering/plan-taskos.md` : undefined,
      });
    }
  } catch {
    // Ignore home scan permission errors.
  }

  return out;
}

export async function detectRunningAgents(): Promise<DetectedProcessAgent[]> {
  try {
    const isWin = process.platform === "win32";
    const { stdout } = isWin
      ? await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], { timeout: 1500, windowsHide: true })
      : await execFileAsync("ps", ["-eo", "comm"], { timeout: 1500 });
    const lines = stdout.toLowerCase().split(/\r?\n/).filter(Boolean);
    const adapters = discoverDynamicAgentAdapters(homedir(), BUILTIN_AGENT_ADAPTERS);
    return adapters
      .filter((a) => a.processNeedles.length > 0)
      .map((matcher) => {
        const count = lines.filter((line) => matcher.processNeedles.some((n) => line.includes(n))).length;
        return { id: matcher.id, name: matcher.name, processCount: count };
      })
      .filter((a) => a.processCount > 0);
  } catch {
    return [];
  }
}

function extraAppDataHints(id: string): string[] {
  if (id === "kiro") return [...appDataMatches("Kiro"), ...appDataMatches("kiro-cli"), ...appDataMatches("kirocrew-desktop")];
  if (id === "xkcode") return appDataMatches("xKCode");
  if (id === "gemini") return appDataMatches("antigravity");
  if (id === "opencode") return appDataMatches("ai.opencode.desktop");
  if (id === "qoder") return appDataMatches("Qoder");
  if (id === "zed") return appDataMatches("Zed");
  return [];
}

export function detectAgentEcosystem(runningAgents: readonly DetectedProcessAgent[] = []): AgentEcosystemEntry[] {
  const home = homedir();
  const runningMap = new Map(runningAgents.map((r) => [r.id, r.processCount] as const));
  const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);

  return adapters.map((spec) => {
    const foundPaths = [
      ...spec.detectRelPaths.map((rel) => join(home, rel)),
      ...extraAppDataHints(spec.id),
    ].filter((p) => existsSync(p));

    const processCount = runningMap.get(spec.id) ?? 0;
    const skillDest = spec.skillRelPath ? join(home, spec.skillRelPath) : undefined;
    const steeringDest = spec.steeringRelPath ? join(home, spec.steeringRelPath) : undefined;
    const mcpDest = spec.mcpConfigRelPath ? join(home, spec.mcpConfigRelPath) : undefined;

    return {
      id: spec.id,
      name: spec.name,
      category: spec.category,
      installed: Boolean(spec.universalStandard) || foundPaths.length > 0 || processCount > 0,
      running: processCount > 0,
      processCount,
      skillSynced: skillDest ? existsSync(join(skillDest, "SKILL.md")) : false,
      steeringSynced: steeringDest ? existsSync(steeringDest) : false,
      mcpConfigured: mcpDest ? fileMentionsTaskos(mcpDest) : false,
      homePaths: foundPaths,
    };
  });
}

function fileMentionsTaskos(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return readFileSync(path, "utf8").includes("plan-taskos");
  } catch {
    return false;
  }
}

function buildUniversalSteeringContent(skillSource: string | null): string {
  const tplPath = skillSource ? join(skillSource, "templates", "universal-steering.md") : "";
  if (tplPath && existsSync(tplPath)) {
    return readFileSync(tplPath, "utf8");
  }
  return [
    "# Plan-TaskOS Mandatory WorkGraph & Universal Swarm Rule",
    "",
    "- Run `plan-taskos serve --daemon --if-not-running` at session start.",
    "- Claim disjoint tasks via `plan-taskos next --claim` / `plan-taskos claim <CODE> --repo <root>`.",
    "- For multi-agent work (`/swarm`), ALWAYS coordinate via `plan-taskos swarm` + `plan-taskos mcp --allow-write`.",
    "- Never hardcode vendor-only coordination; host runtimes act strictly as execution workers.",
    "",
  ].join("\n");
}

function mergeJsonMcpServer(
  filePath: string,
  serverSpec: { readonly command: string; readonly args: readonly string[] }
): boolean {
  try {
    let parsed: Record<string, unknown> = {};
    if (existsSync(filePath)) {
      const raw = readFileSync(filePath, "utf8").trim();
      if (raw) parsed = JSON.parse(raw) as Record<string, unknown>;
    }
    const existingServers = (parsed.mcpServers as Record<string, unknown> | undefined) ?? {};
    if (existingServers["plan-taskos"]) {
      return false;
    }
    const next = {
      ...parsed,
      mcpServers: {
        ...existingServers,
        "plan-taskos": {
          command: serverSpec.command,
          args: [...serverSpec.args],
        },
      },
    };
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export function syncEcosystemSkillsAndSteering(options: {
  readonly skillSource: string | null;
  readonly mcpServerSpec: { readonly command: string; readonly args: readonly string[] };
  readonly dryRun: boolean;
}): {
  readonly synced: boolean;
  readonly targets: readonly string[];
  readonly steeringTargets: readonly string[];
  readonly mcpTargets: readonly string[];
} {
  const home = homedir();
  const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);
  const coverage = detectAgentEcosystem();
  const byId = new Map(coverage.map((c) => [c.id, c] as const));

  const skillTargets = new Set<string>();
  const steeringTargets = new Set<string>();
  const mcpTargets = new Set<string>();

  for (const spec of adapters) {
    const entry = byId.get(spec.id);
    if (!spec.universalStandard && !entry?.installed) continue;

    if (spec.skillRelPath && options.skillSource) {
      skillTargets.add(join(home, spec.skillRelPath));
    }
    if (spec.steeringRelPath && entry?.installed) {
      steeringTargets.add(join(home, spec.steeringRelPath));
    }
    if (spec.mcpConfigRelPath && entry?.installed) {
      mcpTargets.add(join(home, spec.mcpConfigRelPath));
    }
  }

  // Also sync any ~/.x* skill folders if present on the machine without hardcoding one name.
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith(".") && existsSync(join(home, entry.name, "steering"))) {
        steeringTargets.add(join(home, entry.name, "steering", "plan-taskos.md"));
        if (options.skillSource) skillTargets.add(join(home, entry.name, "skills", "plan-taskos"));
      }
    }
  } catch {
    // Ignore home scan errors.
  }

  if (options.dryRun) {
    return {
      synced: false,
      targets: [...skillTargets],
      steeringTargets: [...steeringTargets],
      mcpTargets: [...mcpTargets],
    };
  }

  if (options.skillSource) {
    for (const dest of skillTargets) {
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(options.skillSource, dest, { recursive: true, force: true });
    }
  }

  const steeringBody = buildUniversalSteeringContent(options.skillSource);
  for (const st of steeringTargets) {
    mkdirSync(dirname(st), { recursive: true });
    writeFileSync(st, steeringBody, "utf8");
  }

  for (const mcpPath of mcpTargets) {
    mergeJsonMcpServer(mcpPath, options.mcpServerSpec);
  }

  return {
    synced: Boolean(options.skillSource),
    targets: [...skillTargets],
    steeringTargets: [...steeringTargets],
    mcpTargets: [...mcpTargets],
  };
}
