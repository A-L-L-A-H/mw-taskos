/**
 * OS-Wide Auto-Discovery Registry for MoonWitness & External Git/Plan Workspaces.
 * Persists discovered `.plan/` bundles, `repo*` hubs, and standalone `.git/` repos to
 * `~/.plan-taskos/registry.json` so bare `plan-taskos serve` works without `--repo`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

export interface WorkspaceRegistryEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "plan-hub" | "repo-hub" | "git-repo";
  readonly planIds: readonly string[];
  readonly gitRepoCount: number;
  readonly score: number;
  readonly lastSeenAt: string;
}

export interface WorkspaceRegistry {
  readonly schemaVersion: "1.0.0";
  readonly updatedAt: string;
  readonly entries: readonly WorkspaceRegistryEntry[];
}

const SKIP_DIRS = new Set([
  "windows",
  "program files",
  "program files (x86)",
  "programdata",
  "appdata",
  "$recycle.bin",
  "system volume information",
  "node_modules",
  ".git",
  "target",
  "dist",
  "recovery",
  "perflogs",
  "msocache",
  "temp",
  "tmp",
  "logs",
  "cache",
  "drivers",
  "intel",
  "amd",
  "nvidia",
  "inetpub",
  "downloads",
  "videos",
  "music",
  "pictures",
  "documents",
  "onedrive",
  "desktop",
  "favorites",
  "links",
  "saved games",
  "searches",
  "contacts",
  "3d objects",
  "venv",
  ".venv",
  "__pycache__",
  "build",
  "out",
  "coverage",
  "vendor",
  "pkg",
]);

const HUB_NAMES = new Set(["repo", "repos", "workspace", "workspaces", "projects", "code", "dev"]);

export function defaultRegistryPath(): string {
  return join(homedir(), ".plan-taskos", "registry.json");
}

function listPlanIds(dir: string): string[] {
  const planDir = join(dir, ".plan");
  if (!existsSync(planDir)) return [];
  const ids: string[] = [];
  try {
    for (const entry of readdirSync(planDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (existsSync(join(planDir, entry.name, "manifest.json"))) {
        ids.push(entry.name);
      }
    }
  } catch {
    return [];
  }
  return ids.sort();
}

function countChildGitRepos(dir: string): number {
  let count = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (existsSync(join(dir, entry.name, ".git"))) count++;
    }
  } catch {
    return 0;
  }
  return count;
}

function classifyDir(dir: string, nowIso: string): WorkspaceRegistryEntry | null {
  const planIds = listPlanIds(dir);
  const childGitCount = countChildGitRepos(dir);
  const hasSelfGit = existsSync(join(dir, ".git"));
  const dirName = basename(dir).toLowerCase();

  if (planIds.length === 0 && childGitCount === 0 && !hasSelfGit) {
    return null;
  }

  let kind: WorkspaceRegistryEntry["kind"] = "git-repo";
  if (planIds.length > 0) kind = "plan-hub";
  else if (HUB_NAMES.has(dirName) || childGitCount >= 2) kind = "repo-hub";

  const score =
    planIds.length * 1000 +
    (HUB_NAMES.has(dirName) ? 200 : 0) +
    childGitCount * 20 +
    (hasSelfGit ? 10 : 0);

  return {
    path: resolve(dir),
    name: basename(dir) || dir,
    kind,
    planIds,
    gitRepoCount: childGitCount + (hasSelfGit ? 1 : 0),
    score,
    lastSeenAt: nowIso,
  };
}

function discoverCandidateRoots(): string[] {
  const candidates = new Set<string>([resolve(process.cwd())]);
  const home = homedir();
  candidates.add(home);
  for (const name of HUB_NAMES) candidates.add(join(home, name));

  if (process.platform === "win32") {
    for (let code = 67; code <= 90; code++) {
      const driveRoot = `${String.fromCharCode(code)}:\\`;
      if (!existsSync(driveRoot)) continue;
      candidates.add(driveRoot);
    }
  } else {
    for (const posixBase of ["/srv", "/workspace", "/workspaces", "/repos"]) {
      if (existsSync(posixBase)) candidates.add(posixBase);
    }
  }
  return [...candidates];
}

function safeChildDirs(dir: string): string[] {
  try {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (lower.startsWith(".") || SKIP_DIRS.has(lower)) continue;
      out.push(join(dir, entry.name));
    }
    return out;
  } catch {
    return [];
  }
}

function shouldDescendInto(abs: string, child: string, depth: number): boolean {
  if (depth === 0) return true;
  if (HUB_NAMES.has(basename(abs).toLowerCase())) return true;
  if (HUB_NAMES.has(basename(child).toLowerCase())) return true;
  return existsSync(join(child, ".plan"));
}

function shouldRecordEntry(
  entry: WorkspaceRegistryEntry | null,
  depth: number,
  options: { readonly roots?: readonly string[] }
): boolean {
  if (options?.roots) return true;
  if (depth > 0) return true;
  return (
    entry !== null &&
    (entry.planIds.length > 0 || entry.kind === "repo-hub")
  );
}

export function scanOsWorkspaces(options?: {
  readonly roots?: readonly string[];
  readonly maxDepth?: number;
  readonly maxDirs?: number;
  readonly maxTimeMs?: number;
}): WorkspaceRegistry {
  const roots = options?.roots ? options.roots.map((r) => resolve(r)) : discoverCandidateRoots();
  const maxDepth = options?.maxDepth ?? 2;
  const maxDirs = options?.maxDirs ?? 400;
  const maxTimeMs = options?.maxTimeMs ?? 2500;
  const deadline = Date.now() + maxTimeMs;
  const nowIso = new Date().toISOString();
  const byPath = new Map<string, WorkspaceRegistryEntry>();
  const visited = new Set<string>();
  let visitedCount = 0;

  const visit = (dir: string, depth: number) => {
    if (visitedCount >= maxDirs || Date.now() >= deadline) return;
    const abs = resolve(dir);
    if (visited.has(abs)) return;
    visited.add(abs);
    visitedCount++;

    const entry = classifyDir(abs, nowIso);
    if (entry && shouldRecordEntry(entry, depth, options ?? {})) {
      byPath.set(abs.toLowerCase(), entry);
    }

    if (depth >= maxDepth) return;
    for (const child of safeChildDirs(abs)) {
      if (shouldDescendInto(abs, child, depth)) {
        visit(child, depth + 1);
      }
    }
  };

  for (const r of roots) {
    if (visitedCount >= maxDirs || Date.now() >= deadline) break;
    visit(r, 0);
  }

  const entries = [...byPath.values()].sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return { schemaVersion: "1.0.0", updatedAt: nowIso, entries };
}

export function saveRegistry(registry: WorkspaceRegistry, registryPath = defaultRegistryPath()): void {
  mkdirSync(resolve(registryPath, ".."), { recursive: true });
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
}

export function loadOrScanRegistry(options?: {
  readonly registryPath?: string;
  readonly forceScan?: boolean;
  readonly roots?: readonly string[];
}): WorkspaceRegistry {
  const path = options?.registryPath ?? defaultRegistryPath();
  if (!options?.forceScan && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as WorkspaceRegistry;
      if (parsed && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        return parsed;
      }
    } catch {
      // Re-scan if registry file is corrupted.
    }
  }
  const scanned = scanOsWorkspaces({ roots: options?.roots });
  saveRegistry(scanned, path);
  return scanned;
}

export function pickDefaultWorkspace(registry: WorkspaceRegistry, explicitRepo?: string): string {
  if (explicitRepo) return resolve(explicitRepo);
  const cwd = resolve(process.cwd());
  if (listPlanIds(cwd).length > 0) return cwd;
  for (const e of registry.entries) {
    if (e.planIds.length > 0 && existsSync(e.path)) return e.path;
  }
  for (const e of registry.entries) {
    if (e.kind === "repo-hub" && existsSync(e.path)) return e.path;
  }
  return registry.entries[0]?.path ?? cwd;
}
