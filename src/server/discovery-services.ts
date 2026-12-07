/**
 * Loopback service probing and workspace repository scanning.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { DiscoveredService, WorkspaceRepoState } from "./discovery-types.js";

const execFileAsync = promisify(execFile);

export const LOOPBACK_SERVICES: readonly { id: string; name: string; port: number; path: string }[] = [
  { id: "local-ai-gateway", name: "Local AI Gateway", port: 3425, path: "/v1/models" },
  { id: "rocksoul-cockpit", name: "RockSoul Cockpit", port: 4500, path: "/health" },
  { id: "rocksoul-gateway", name: "RockSoul Gateway", port: 4510, path: "/health" },
  { id: "rocksoul-core", name: "RockSoul Core", port: 4520, path: "/health" },
  { id: "rocksoul-mcp", name: "RockSoul MCP", port: 4530, path: "/health" },
  { id: "rocksoul-sandbox", name: "RockSoul Sandbox", port: 4540, path: "/health" },
  { id: "mw-echo", name: "MW Echo", port: 4310, path: "/healthz" },
  { id: "mw-lab", name: "MW Lab Git", port: 4400, path: "/healthz" },
  { id: "mw-rid", name: "MW RID Auth", port: 4480, path: "/healthz" },
  { id: "mw-dock", name: "MW Dock API", port: 4000, path: "/livez" },
  { id: "ollama", name: "Ollama Local AI", port: 11434, path: "/api/tags" },
  { id: "lm-studio", name: "LM Studio", port: 1234, path: "/v1/models" },
  { id: "vllm", name: "vLLM Server", port: 8000, path: "/v1/models" },
  { id: "verdaccio", name: "Verdaccio Registry", port: 4873, path: "/-/ping" },
];

/**
 * Extract Antigravity LanguageServer listening ports from process command lines
 * (`language_server_* --extension_server_port N` / `--server_port N`). Only lines that
 * belong to the Antigravity LanguageServer binary are considered.
 */
export function extractAntigravityLanguageServerPorts(commandLines: readonly string[]): number[] {
  const ports = new Set<number>();
  for (const line of commandLines) {
    if (!/language_server/i.test(line) || !/antigravity/i.test(line)) continue;
    for (const m of line.matchAll(/--(?:extension_server_port|server_port|lsp_port)(?:=|\s+)(\d{2,5})/gi)) {
      const port = Number(m[1]);
      if (port > 0 && port < 65536) ports.add(port);
    }
  }
  return [...ports];
}

const PROBE_CACHE_TTL_MS = 5000;
const REPO_CACHE_TTL_MS = 5000;

let cachedProbes: { expiresAt: number; data: DiscoveredService[] } | null = null;
let cachedRepos: { root: string; expiresAt: number; data: WorkspaceRepoState[] } | null = null;

async function probeSingleService(spec: {
  id: string;
  name: string;
  port: number;
  path: string;
}): Promise<DiscoveredService> {
  const url = `http://127.0.0.1:${spec.port}`;
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 220);
  const headers: Record<string, string> =
    spec.port === 3425 ? { authorization: `Bearer ${process.env.TASKOS_AI_API_KEY ?? "magpie"}` } : {};
  try {
    const res = await fetch(`${url}${spec.path}`, { headers, signal: controller.signal });
    return {
      id: spec.id,
      name: spec.name,
      port: spec.port,
      url,
      online: res.status < 500,
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      id: spec.id,
      name: spec.name,
      port: spec.port,
      url,
      online: false,
      latencyMs: Date.now() - start,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe Antigravity LanguageServer instances discovered from running command lines.
 */
export async function probeAntigravityLanguageServers(
  commandLines: readonly string[]
): Promise<DiscoveredService[]> {
  const ports = extractAntigravityLanguageServerPorts(commandLines);
  return Promise.all(
    ports.map((port, idx) =>
      probeSingleService({
        id: idx === 0 ? "antigravity-ls" : `antigravity-ls-${port}`,
        name: `Antigravity LanguageServer (:${port})`,
        port,
        path: "/healthz",
      })
    )
  );
}

export async function probeLocalServices(opts?: {
  readonly antigravityCommandLines?: readonly string[];
  readonly skipCache?: boolean;
}): Promise<DiscoveredService[]> {
  const hasCustomOpts = Boolean((opts?.antigravityCommandLines?.length ?? 0) > 0 || opts?.skipCache);
  if (!hasCustomOpts && cachedProbes && Date.now() < cachedProbes.expiresAt) {
    return cachedProbes.data;
  }
  const [base, agServices] = await Promise.all([
    Promise.all(LOOPBACK_SERVICES.map((svc) => probeSingleService(svc))),
    opts?.antigravityCommandLines?.length
      ? probeAntigravityLanguageServers(opts.antigravityCommandLines)
      : Promise.resolve([]),
  ]);
  const data = [...base, ...agServices];
  if (!hasCustomOpts) {
    cachedProbes = { expiresAt: Date.now() + PROBE_CACHE_TTL_MS, data };
  }
  return data;
}

async function readSingleRepoState(name: string, repoDir: string): Promise<WorkspaceRepoState> {
  try {
    const [br, st] = await Promise.all([
      execFileAsync("git", ["-C", repoDir, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 1500, windowsHide: true }),
      execFileAsync("git", ["-C", repoDir, "status", "--porcelain=v1", "-z"], { timeout: 1500, windowsHide: true }),
    ]);
    const dirtyCount = st.stdout.split("\0").filter((entry) => entry.length >= 4).length;
    return { name, branch: br.stdout.trim() || "detached", dirtyCount };
  } catch {
    return { name, branch: "unknown", dirtyCount: 0 };
  }
}

function listRepoCandidates(repoRoot: string): { name: string; dir: string }[] {
  const candidates: { name: string; dir: string }[] = [];
  if (existsSync(join(repoRoot, ".git"))) {
    candidates.push({ name: repoRoot.split(/[\\/]/).pop() ?? "repo", dir: repoRoot });
    return candidates;
  }
  if (!existsSync(repoRoot)) return candidates;
  for (const entry of readdirSync(repoRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = join(repoRoot, entry.name);
    if (existsSync(join(dir, ".git"))) candidates.push({ name: entry.name, dir });
  }
  return candidates;
}

export async function scanWorkspaceRepos(repoRoot: string): Promise<WorkspaceRepoState[]> {
  const now = Date.now();
  if (cachedRepos?.root === repoRoot && cachedRepos.expiresAt > now) {
    return cachedRepos.data;
  }
  const candidates = listRepoCandidates(repoRoot);
  const data = await Promise.all(candidates.map((c) => readSingleRepoState(c.name, c.dir)));
  cachedRepos = { root: repoRoot, expiresAt: now + REPO_CACHE_TTL_MS, data };
  return data;
}
