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

/**
 * Strict needle match: the needle must not be glued to other identifier characters on the left or
 * right (`my-cursor-notes` and `cursor-notes` and `cursors` do NOT match `cursor`).
 * Punctuation separators like `/`, `\`, `.`, space, `=`, `"` still act as boundaries.
 */
export function matchesProcessNeedle(text: string, needle: string): boolean {
  if (!text || !needle) return false;
  const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`, "i").test(text);
}

export interface ProcessTreeNode {
  readonly pid: number;
  readonly ppid?: number;
  /** ISO string or epoch-ms. */
  readonly processStartTime?: string | number;
}

function startMs(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value) return Date.parse(value);
  return Number.NaN;
}

/**
 * Map every pid to its Electron-style root pid. A child is attached to a parent ONLY when both
 * start times are known and `parent.processStartTime <= child.processStartTime`; otherwise the
 * ppid is a recycled OS PID and the child stays its own root.
 */
export function resolveProcessRoots(procs: readonly ProcessTreeNode[]): Map<number, number> {
  const byPid = new Map<number, ProcessTreeNode>();
  for (const p of procs) byPid.set(p.pid, p);
  const parentOf = (p: ProcessTreeNode): ProcessTreeNode | undefined => {
    if (p.ppid === undefined || p.ppid === p.pid) return undefined;
    const parent = byPid.get(p.ppid);
    if (!parent) return undefined;
    const pMs = startMs(parent.processStartTime);
    const cMs = startMs(p.processStartTime);
    if (!Number.isFinite(pMs) || !Number.isFinite(cMs) || pMs > cMs) return undefined;
    return parent;
  };
  const roots = new Map<number, number>();
  for (const p of procs) {
    let cur = p;
    const seen = new Set<number>([p.pid]);
    for (;;) {
      const parent = parentOf(cur);
      if (!parent || seen.has(parent.pid)) break;
      seen.add(parent.pid);
      cur = parent;
    }
    roots.set(p.pid, cur.pid);
  }
  return roots;
}

export function autoDiscoverHomeAdapters(home: string, knownRoots: Set<string>): AgentAdapterSpec[] {
  const found: AgentAdapterSpec[] = [];
  try {
    for (const entry of readdirSync(home, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(".")) continue;
      if (knownRoots.has(entry.name.toLowerCase())) continue;
      const base = join(home, entry.name);
      const hasSkills = existsSync(join(base, "skills"));
      const hasSteering = existsSync(join(base, "steering"));
      const hasRules = existsSync(join(base, "rules"));
      const mcpRel = existsSync(join(base, "mcp.json"))
        ? `${entry.name}/mcp.json`
        : existsSync(join(base, "settings", "mcp.json"))
          ? `${entry.name}/settings/mcp.json`
          : undefined;
      if (!hasSkills && !hasSteering && !hasRules && !mcpRel) continue;
      const cleanId = entry.name.replace(/^\./, "").toLowerCase();
      found.push({
        id: cleanId,
        name: `${basename(base).replace(/^\./, "")} (Auto-Discovered)`,
        category: "cli",
        processNeedles: [cleanId],
        detectRelPaths: [entry.name],
        skillRelPath: hasSkills ? `${entry.name}/skills/plan-taskos` : undefined,
        steeringRelPath: hasSteering
          ? `${entry.name}/steering/plan-taskos.md`
          : hasRules
            ? `${entry.name}/rules/plan-taskos.md`
            : undefined,
        mcpConfigRelPath: mcpRel,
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
        const count = lines.filter((line) => matcher.processNeedles.some((n) => matchesProcessNeedle(line, n))).length;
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