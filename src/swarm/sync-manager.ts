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
  realpathSync,
  rmSync,
  statSync,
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

function formatTomlMcpSection(spec: McpServerSyncSpec, keyToken = "plan-taskos"): string {
  const argsList = spec.args.map((a) => `"${escapeTomlBasicString(a)}"`).join(", ");
  return [
    `[mcp_servers.${keyToken}]`,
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
    // Support double-quoted, single-quoted, and unquoted TOML keys with optional whitespace
    const headerRegex = /^\[mcp_servers\.\s*("plan-taskos"|'plan-taskos'|plan-taskos)\s*\]\s*$/m;
    const match = headerRegex.exec(raw);
    const keyToken = match?.[1] ?? "plan-taskos";
    const desiredSection = formatTomlMcpSection(serverSpec, keyToken).replaceAll("\n", newline);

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
      // Any TOML table header ends the current table, including unrelated sections.
      const nextHeaderMatch = /\r?\n\[[^\r\n]+\]/.exec(rest);
      const end = nextHeaderMatch ? afterHeader + nextHeaderMatch.index + (nextHeaderMatch[0].startsWith("\r\n") ? 2 : 1) : raw.length;
      const currentSection = raw.slice(start, end).trimEnd();
      // Normalize both sides before comparison to handle newline differences
      const normCurrent = currentSection.replace(/\r?\n/g, "\n");
      const normDesired = desiredSection.replace(/\r?\n/g, "\n");
      if (normCurrent === normDesired) {
        return false;
      }
      const before = raw.slice(0, start);
      const after = raw.slice(end);
      // Simplified newline handling: ensure before ends with newline, desiredSection ends with newline, after has no leading newline
      const cleanBefore = before.endsWith("\n") || before.endsWith("\r\n") ? before : `${before}${newline}`;
      const cleanDesired = desiredSection.endsWith(newline) ? desiredSection : `${desiredSection}${newline}`;
      const cleanAfter = after.startsWith("\n") || after.startsWith("\r\n") ? after.slice(after.startsWith("\r\n") ? 2 : 1) : after;
      updated = `${cleanBefore}${cleanDesired}${cleanAfter}`;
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

  let resolvedSkillSource: string | null = null;
  if (options.skillSource) {
    try {
      resolvedSkillSource = realpathSync(options.skillSource);
    } catch {
      resolvedSkillSource = null;
    }
  }

  for (const spec of adapters) {
    const entry = byId.get(spec.id);
    if (!spec.universalStandard && !entry?.installed) continue;

    if (spec.skillRelPath && resolvedSkillSource) {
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
        if (resolvedSkillSource) skillTargets.add(join(home, entry.name, "skills", "plan-taskos"));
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

  if (resolvedSkillSource) {
    const extraSkillDir = join(resolvedSkillSource, "universal-swarm");
    const hasExtraSkill = existsSync(join(extraSkillDir, "SKILL.md"));
    for (const dest of skillTargets) {
      try {
        // A previous run (or another tool) may have left a *file* at the skill path.
        // cpSync() refuses to replace a non-directory, so clear it first.
        // Use statSync (follows symlinks) so a symlink-to-directory is treated as a directory.
        if (existsSync(dest) && !statSync(dest).isDirectory()) {
          rmSync(dest, { force: true });
        }
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(resolvedSkillSource, dest, { recursive: true, force: true });
        if (hasExtraSkill) {
          const siblingDest = join(dirname(dest), "universal-swarm");
          if (existsSync(siblingDest) && !statSync(siblingDest).isDirectory()) {
            rmSync(siblingDest, { force: true });
          }
          cpSync(extraSkillDir, siblingDest, { recursive: true, force: true });
        }
      } catch {
        // One unwritable target must never abort the whole sync.
      }
    }
  }

  const steeringBody = buildUniversalSteeringContent(resolvedSkillSource);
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