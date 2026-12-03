/**
 * Sync Manager - Skill, steering, and MCP sync for agent ecosystem
 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { BUILTIN_AGENT_ADAPTERS } from "./builtin-adapters.js";
import { discoverDynamicAgentAdapters, detectRunningAgents, detectAgentEcosystem } from "./detector.js";
import type { AgentAdapterSpec, AgentEcosystemEntry } from "./ecosystem-types.js";
import type { DetectedProcessAgent } from "./ecosystem-types.js";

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

export interface McpServerSyncSpec {
  readonly command: string;
  readonly args: readonly string[];
}

function escapeTomlBasicString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"");
}

function formatTomlMcpSection(spec: McpServerSyncSpec): string {
  const argsList = spec.args.map((a) => `"${escapeTomlBasicString(a)}"`).join(", ");
  return [
    "[mcp_servers.plan-taskos]",
    `command = "${escapeTomlBasicString(spec.command)}"`,
    `args = [${argsList}]`,
  ].join("\n");
}

export function mergeJsonMcpServer(
  filePath: string,
  serverSpec: McpServerSyncSpec
): boolean {
  try {
    let parsed: Record<string, unknown> = {};
    if (existsSync(filePath)) {
      const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").trim();
      if (raw) parsed = JSON.parse(raw) as Record<string, unknown>;
    }
    const existingServers = (parsed.mcpServers as Record<string, unknown> | undefined) ?? {};
    const isClaudeConfig = filePath.toLowerCase().endsWith(".claude.json");
    const desiredEntry: Record<string, unknown> = {
      ...(isClaudeConfig ? { type: "stdio" } : {}),
      command: serverSpec.command,
      args: [...serverSpec.args],
    };
    const current = existingServers["plan-taskos"] as Record<string, unknown> | undefined;
    if (
      current &&
      current.command === desiredEntry.command &&
      JSON.stringify(current.args ?? []) === JSON.stringify(desiredEntry.args) &&
      (!isClaudeConfig || current.type === "stdio")
    ) {
      return false;
    }
    const next = {
      ...parsed,
      mcpServers: {
        ...existingServers,
        "plan-taskos": desiredEntry,
      },
    };
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export function mergeTomlMcpServer(
  filePath: string,
  serverSpec: McpServerSyncSpec
): boolean {
  try {
    const raw = existsSync(filePath) ? readFileSync(filePath, "utf8").replace(/^\uFEFF/, "") : "";
    const newline = raw.includes("\r\n") ? "\r\n" : "\n";
    const desiredSection = formatTomlMcpSection(serverSpec).replaceAll("\n", newline);
    const headerRegex = /^\[mcp_servers\.(?:"plan-taskos"|plan-taskos)\]\s*$/m;
    const match = headerRegex.exec(raw);

    let updated: string;
    if (!match) {
      const trimmed = raw.replace(/\s+$/, "");
      updated = trimmed
        ? `${trimmed}${newline}${newline}${desiredSection}${newline}`
        : `${desiredSection}${newline}`;
    } else {
      const start = match.index;
      const afterHeader = start + match[0].length;
      const rest = raw.slice(afterHeader);
      const nextHeaderMatch = /\r?\n\[[^\r\n]+\]/.exec(rest);
      const end = nextHeaderMatch ? afterHeader + nextHeaderMatch.index + (nextHeaderMatch[0].startsWith("\r\n") ? 2 : 1) : raw.length;
      const currentSection = raw.slice(start, end).trimEnd();
      if (currentSection === desiredSection) {
        return false;
      }
      const before = raw.slice(0, start);
      const after = raw.slice(end);
      updated = `${before}${desiredSection}${newline}${after ? (after.startsWith("\n") || after.startsWith("\r\n") ? "" : newline) + after : ""}`;
    }

    if (updated === raw) return false;
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, updated, "utf8");
    return true;
  } catch {
    return false;
  }
}

export async function syncEcosystemSkillsAndSteering(options: {
  readonly skillSource: string | null;
  readonly mcpServerSpec: { readonly command: string; readonly args: readonly string[] };
  readonly dryRun: boolean;
}): Promise<{
  readonly synced: boolean;
  readonly targets: readonly string[];
  readonly steeringTargets: readonly string[];
  readonly mcpTargets: readonly string[];
}> {
  const home = homedir();
  const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);
  const runningAgents = await detectRunningAgents();
  const coverage = detectAgentEcosystem(runningAgents);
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
    const extraSkillDir = join(options.skillSource, "universal-swarm");
    const hasExtraSkill = existsSync(join(extraSkillDir, "SKILL.md"));
    for (const dest of skillTargets) {
      try {
        // A previous run (or another tool) may have left a *file* at the skill path.
        // cpSync() refuses to replace a non-directory, so clear it first.
        if (existsSync(dest) && !lstatSync(dest).isDirectory()) {
          rmSync(dest, { force: true });
        }
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(options.skillSource, dest, { recursive: true, force: true });
        if (hasExtraSkill) {
          const siblingDest = join(dirname(dest), "universal-swarm");
          if (existsSync(siblingDest) && !lstatSync(siblingDest).isDirectory()) {
            rmSync(siblingDest, { force: true });
          }
          cpSync(extraSkillDir, siblingDest, { recursive: true, force: true });
        }
      } catch {
        // One unwritable target must never abort the whole sync.
      }
    }
  }

  const steeringBody = buildUniversalSteeringContent(options.skillSource);
  for (const st of steeringTargets) {
    try {
      mkdirSync(dirname(st), { recursive: true });
      writeFileSync(st, steeringBody, "utf8");
    } catch {
      // Ignore per-target write failures.
    }
  }

  for (const mcpPath of mcpTargets) {
    if (mcpPath.toLowerCase().endsWith(".toml")) {
      mergeTomlMcpServer(mcpPath, options.mcpServerSpec);
    } else {
      mergeJsonMcpServer(mcpPath, options.mcpServerSpec);
    }
  }

  return {
    synced: Boolean(options.skillSource),
    targets: [...skillTargets],
    steeringTargets: [...steeringTargets],
    mcpTargets: [...mcpTargets],
  };
}