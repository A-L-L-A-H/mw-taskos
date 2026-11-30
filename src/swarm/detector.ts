/**
 * Agent Detection - Detect running agents and ecosystem
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

import { BUILTIN_AGENT_ADAPTERS, extraAppDataHints } from "./builtin-adapters.js";
import type { AgentAdapterSpec, AgentEcosystemEntry, DetectedProcessAgent } from "./ecosystem-types.js";

const execFileAsync = promisify(execFile);

export function discoverDynamicAgentAdapters(home: string, known: readonly AgentAdapterSpec[]): AgentAdapterSpec[] {
  const out = [...known];
  const knownRoots = new Set(
    known.flatMap((s) => s.detectRelPaths.map((p) => p.split("/")[0]?.toLowerCase() ?? ""))
  );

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
    const home = homedir();
    const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);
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

function fileMentionsTaskos(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return readFileSync(path, "utf8").includes("plan-taskos");
  } catch {
    return false;
  }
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