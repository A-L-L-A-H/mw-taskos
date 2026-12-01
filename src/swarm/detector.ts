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

function loadCustomAdapters(home: string): AgentAdapterSpec[] {
  const customCfg = join(home, ".plan-taskos", "adapters.json");
  if (!existsSync(customCfg)) return [];
  try {
    const parsed = JSON.parse(readFileSync(customCfg, "utf8")) as { agents?: AgentAdapterSpec[] };
    return (parsed.agents ?? []).filter((a) => Boolean(a.id && a.name));
  } catch {
    return [];
  }
}

function autoDiscoverHomeAdapters(home: string, knownRoots: Set<string>): AgentAdapterSpec[] {
  const found: AgentAdapterSpec[] = [];
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(".")) continue;
      if (knownRoots.has(entry.name.toLowerCase())) continue;
      const base = join(home, entry.name);
      const hasSkills = existsSync(join(base, "skills"));
      const hasSteering = existsSync(join(base, "steering"));
      if (!hasSkills && !hasSteering) continue;
      const cleanId = entry.name.replace(/^\./, "").toLowerCase();
      found.push({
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
  return found;
}

export function discoverDynamicAgentAdapters(home: string, known: readonly AgentAdapterSpec[]): AgentAdapterSpec[] {
  const knownRoots = new Set(
    known.flatMap((s) => s.detectRelPaths.map((p) => p.split("/")[0]?.toLowerCase() ?? ""))
  );
  return [...known, ...loadCustomAdapters(home), ...autoDiscoverHomeAdapters(home, knownRoots)];
}

const RUNNING_AGENTS_CACHE_TTL_MS = 5000;
let cachedRunningAgents: { expiresAt: number; data: DetectedProcessAgent[] } | null = null;
let inFlightRunningAgents: Promise<DetectedProcessAgent[]> | null = null;

async function fetchRunningAgents(): Promise<DetectedProcessAgent[]> {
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

export async function detectRunningAgents(): Promise<DetectedProcessAgent[]> {
  if (cachedRunningAgents && Date.now() < cachedRunningAgents.expiresAt) {
    return cachedRunningAgents.data;
  }
  if (inFlightRunningAgents) {
    return inFlightRunningAgents;
  }
  inFlightRunningAgents = fetchRunningAgents()
    .then((data) => {
      cachedRunningAgents = { expiresAt: Date.now() + RUNNING_AGENTS_CACHE_TTL_MS, data };
      return data;
    })
    .finally(() => {
      inFlightRunningAgents = null;
    });
  return inFlightRunningAgents;
}

function fileMentionsTaskos(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    return readFileSync(path, "utf8").includes("plan-taskos");
  } catch {
    return false;
  }
}

function buildEcosystemEntry(
  spec: AgentAdapterSpec,
  home: string,
  runningMap: ReadonlyMap<string, number>
): AgentEcosystemEntry {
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
}

export function detectAgentEcosystem(runningAgents: readonly DetectedProcessAgent[] = []): AgentEcosystemEntry[] {
  const home = homedir();
  const runningMap = new Map(runningAgents.map((r) => [r.id, r.processCount] as const));
  const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);
  return adapters.map((spec) => buildEcosystemEntry(spec, home, runningMap));
}