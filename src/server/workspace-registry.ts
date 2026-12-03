/**
 * OS-Wide Auto-Discovery Registry for MoonWitness & External Git/Plan Workspaces.
 * Persists discovered `.plan/` bundles, `repo*` hubs, and standalone `.git/` repos to
 * `~/.plan-taskos/registry.json` and reads/writes discovery configuration at
 * `~/.plan-taskos/config.json` so bare `plan-taskos serve` works without `--repo`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";

export const DEFAULT_MAX_DEPTH = 6;
export const DEFAULT_MAX_DIRS = 5000;
export const DEFAULT_SCAN_TIMEOUT_MS = 15_000;
export const DEFAULT_EXCLUDE_ROOTS: readonly string[] = [
  "node_modules",
  ".git",
  "dist",
  "vendor",
];

export interface WorkspaceDiscoveryConfig {
  readonly scanRoots: readonly string[];
  readonly maxDepth: number;
  readonly maxDirs: number;
  readonly scanTimeoutMs: number;
  readonly excludeRoots: readonly string[];
}

export interface ScanWorkspacesOptions {
  readonly scanRoots?: readonly string[];
  /** Backward-compatible alias for `scanRoots`. */
  readonly roots?: readonly string[];
  readonly maxDepth?: number;
  readonly maxDirs?: number;
  readonly scanTimeoutMs?: number;
  /** Backward-compatible alias for `scanTimeoutMs`. */
  readonly maxTimeMs?: number;
  readonly excludeRoots?: readonly string[];
  /** Custom path to `config.json`, or `null` to bypass reading config from disk. */
  readonly configPath?: string | null;
}

export interface WorkspaceRegistryEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "plan-hub" | "repo-hub" | "git-repo";
  readonly planIds: readonly string[];
  readonly gitRepoCount: number;
  readonly score: number;
  readonly lastSeenAt: string;
  readonly githubAccount?: string;
  readonly githubAccounts?: readonly string[];
}

export interface WorkspaceRegistry {
  readonly schemaVersion: "1.0.0";
  readonly updatedAt: string;
  readonly entries: readonly WorkspaceRegistryEntry[];
}

const OS_SYSTEM_SKIP_DIRS = new Set([
  "windows",
  "program files",
  "program files (x86)",
  "programdata",
  "appdata",
  "$recycle.bin",
  "system volume information",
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
  "proc",
  "sys",
  "dev",
  "lost+found",
]);

const HUB_NAMES = new Set(["repo", "repos", "workspace", "workspaces", "projects", "code", "dev"]);
const IS_WIN32 = process.platform === "win32";
const WINDOWS_DRIVE_ONLY_RE = /^[a-zA-Z]:$/;
const WINDOWS_ABS_RE = /^[a-zA-Z]:[\\/]/;

export function defaultRegistryPath(): string {
  return join(homedir(), ".plan-taskos", "registry.json");
}

export function defaultConfigPath(): string {
  return join(homedir(), ".plan-taskos", "config.json");
}

function canonicalPathKey(absPath: string): string {
  const trimmed = absPath.replace(/[\\/]+$/, "") || absPath;
  return IS_WIN32 ? trimmed.toLowerCase() : trimmed;
}

function expandTilde(rawPath: string): string {
  if (rawPath === "~") return homedir();
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homedir(), rawPath.slice(2));
  }
  return rawPath;
}

function normalizeScanRoot(rawRoot: string): string | null {
  const trimmed = rawRoot.trim();
  if (!trimmed) return null;
  const expanded = expandTilde(trimmed);
  const withDriveSlash = WINDOWS_DRIVE_ONLY_RE.test(expanded) ? `${expanded}\\` : expanded;
  if (!IS_WIN32 && WINDOWS_ABS_RE.test(withDriveSlash)) {
    // Preserve Windows-style drive paths cleanly on POSIX so existsSync skips them without resolving under CWD.
    return withDriveSlash;
  }
  return resolve(withDriveSlash);
}

function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    const normalized = normalizeScanRoot(raw);
    if (!normalized) continue;
    const key = canonicalPathKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function normalizePositiveInt(value: unknown, fallback: number, min = 1): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return floored >= min ? floored : fallback;
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function readRawJsonObject(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Corrupted config falls back to defaults.
  }
  return {};
}

function resolveConfigSection(raw: Record<string, unknown>): Record<string, unknown> {
  const nested =
    raw.discovery && typeof raw.discovery === "object" && !Array.isArray(raw.discovery)
      ? (raw.discovery as Record<string, unknown>)
      : {};
  return { ...nested, ...raw };
}

/**
 * Read workspace discovery configuration from `~/.plan-taskos/config.json`.
 * Falls back to defaults when the file is absent, malformed, or omits fields.
 */
export function readWorkspaceConfig(configPath = defaultConfigPath()): WorkspaceDiscoveryConfig {
  const raw = readRawJsonObject(configPath);
  const merged = resolveConfigSection(raw);
  const scanRoots = normalizeStringArray(merged.scanRoots) ?? [];
  const excludeRoots = normalizeStringArray(merged.excludeRoots) ?? [...DEFAULT_EXCLUDE_ROOTS];
  return {
    scanRoots: dedupePaths(scanRoots),
    maxDepth: normalizePositiveInt(merged.maxDepth, DEFAULT_MAX_DEPTH, 0),
    maxDirs: normalizePositiveInt(merged.maxDirs, DEFAULT_MAX_DIRS, 1),
    scanTimeoutMs: normalizePositiveInt(merged.scanTimeoutMs, DEFAULT_SCAN_TIMEOUT_MS, 1),
    excludeRoots,
  };
}

/**
 * Merge and persist workspace discovery configuration to `~/.plan-taskos/config.json`,
 * preserving unrelated user config keys (`host`, `port`, `activeWorkspace`, `ai`, etc.).
 */
export function writeWorkspaceConfig(
  patch: Partial<WorkspaceDiscoveryConfig>,
  configPath = defaultConfigPath()
): WorkspaceDiscoveryConfig {
  const existingRaw = readRawJsonObject(configPath);
  const current = readWorkspaceConfig(configPath);
  const nextConfig: WorkspaceDiscoveryConfig = {
    scanRoots: patch.scanRoots !== undefined ? dedupePaths(patch.scanRoots) : current.scanRoots,
    maxDepth:
      patch.maxDepth !== undefined
        ? normalizePositiveInt(patch.maxDepth, current.maxDepth, 0)
        : current.maxDepth,
    maxDirs:
      patch.maxDirs !== undefined
        ? normalizePositiveInt(patch.maxDirs, current.maxDirs, 1)
        : current.maxDirs,
    scanTimeoutMs:
      patch.scanTimeoutMs !== undefined
        ? normalizePositiveInt(patch.scanTimeoutMs, current.scanTimeoutMs, 1)
        : current.scanTimeoutMs,
    excludeRoots:
      patch.excludeRoots !== undefined
        ? (normalizeStringArray(patch.excludeRoots) ?? [...DEFAULT_EXCLUDE_ROOTS])
        : current.excludeRoots,
  };

  const payload: Record<string, unknown> = {
    ...existingRaw,
    scanRoots: [...nextConfig.scanRoots],
    maxDepth: nextConfig.maxDepth,
    maxDirs: nextConfig.maxDirs,
    scanTimeoutMs: nextConfig.scanTimeoutMs,
    excludeRoots: [...nextConfig.excludeRoots],
    updatedAt: new Date().toISOString(),
  };

  mkdirSync(resolve(configPath, ".."), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return nextConfig;
}

/**
 * Extract the GitHub owner/account name from a git remote URL (HTTPS, SSH, or SCP-like).
 */
export function parseGithubAccountFromUrl(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;
  const match = /github\.com(?::\d+)?[:/](?:[^@/\s]+@)?([A-Za-z0-9_.-]+)\/[A-Za-z0-9_.-]+/i.exec(trimmed);
  if (!match) return null;
  return match[1] ?? null;
}

function resolveGitConfigFile(dir: string): string | null {
  const dotGit = join(dir, ".git");
  if (!existsSync(dotGit)) return null;
  try {
    const stats = statSync(dotGit);
    if (stats.isDirectory()) {
      const cfg = join(dotGit, "config");
      return existsSync(cfg) ? cfg : null;
    }
    if (stats.isFile()) {
      const content = readFileSync(dotGit, "utf8");
      const match = /^gitdir:\s*(.+)$/im.exec(content);
      if (!match?.[1]) return null;
      const gitDir = resolve(dir, match[1].trim());
      const directCfg = join(gitDir, "config");
      if (existsSync(directCfg)) return directCfg;
      const commonDirFile = join(gitDir, "commondir");
      if (existsSync(commonDirFile)) {
        const commonRel = readFileSync(commonDirFile, "utf8").trim();
        const commonCfg = join(resolve(gitDir, commonRel), "config");
        if (existsSync(commonCfg)) return commonCfg;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function readGitRemoteGithubAccounts(dir: string): string[] {
  const configFile = resolveGitConfigFile(dir);
  if (!configFile) return [];
  try {
    const content = readFileSync(configFile, "utf8");
    const lines = content.split(/\r?\n/);
    const originAccounts: string[] = [];
    const otherAccounts: string[] = [];
    let currentRemote = "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      const sectionMatch = /^\[remote\s+"([^"]+)"\]$/i.exec(line);
      if (sectionMatch) {
        currentRemote = sectionMatch[1] ?? "";
        continue;
      }
      if (line.startsWith("[")) {
        currentRemote = "";
        continue;
      }
      if (!currentRemote) continue;
      const urlMatch = /^url\s*=\s*(.+)$/i.exec(line);
      if (!urlMatch?.[1]) continue;
      const account = parseGithubAccountFromUrl(urlMatch[1]);
      if (!account) continue;
      if (currentRemote === "origin") originAccounts.push(account);
      else otherAccounts.push(account);
    }

    return [...new Set([...originAccounts, ...otherAccounts])];
  } catch {
    return [];
  }
}

function readPlanManifestOrgs(dir: string, planIds: readonly string[]): string[] {
  const orgs: string[] = [];
  for (const planId of planIds) {
    const manifestPath = join(dir, ".plan", planId, "manifest.json");
    if (!existsSync(manifestPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { repo?: { org?: unknown } };
      const org = typeof parsed.repo?.org === "string" ? parsed.repo.org.trim() : "";
      if (org) orgs.push(org);
    } catch {
      continue;
    }
  }
  return orgs;
}

/**
 * Detect associated GitHub account/org names for a workspace directory from
 * `.git/config` remotes first, then `.plan/<id>/manifest.json` `repo.org`.
 */
export function detectGithubAccountsForDir(dir: string, planIds?: readonly string[]): string[] {
  const ids = planIds ?? listPlanIds(dir);
  const remoteAccounts = readGitRemoteGithubAccounts(dir);
  const manifestOrgs = readPlanManifestOrgs(dir, ids);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [...remoteAccounts, ...manifestOrgs]) {
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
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

  const githubAccounts = detectGithubAccountsForDir(dir, planIds);

  return {
    path: resolve(dir),
    name: basename(dir) || dir,
    kind,
    planIds,
    gitRepoCount: childGitCount + (hasSelfGit ? 1 : 0),
    score,
    lastSeenAt: nowIso,
    ...(githubAccounts[0] ? { githubAccount: githubAccounts[0] } : {}),
    ...(githubAccounts.length > 0 ? { githubAccounts } : {}),
  };
}

function discoverCandidateRoots(): string[] {
  const candidates = new Set<string>([resolve(process.cwd())]);
  const home = homedir();
  candidates.add(home);
  for (const name of HUB_NAMES) candidates.add(join(home, name));

  if (IS_WIN32) {
    for (let code = 67; code <= 90; code++) {
      const driveRoot = `${String.fromCharCode(code)}:\\`;
      if (!existsSync(driveRoot)) continue;
      candidates.add(driveRoot);
    }
  } else {
    for (const posixBase of ["/srv", "/workspace", "/workspaces", "/repos", "/projects", "/opt/repos"]) {
      if (existsSync(posixBase)) candidates.add(posixBase);
    }
  }
  return [...candidates];
}

interface CompiledExcludeRules {
  readonly names: Set<string>;
  readonly absoluteKeys: Set<string>;
  readonly relativeSuffixes: readonly string[];
}

function compileExcludeRules(excludeRoots: readonly string[]): CompiledExcludeRules {
  const names = new Set<string>();
  const absoluteKeys = new Set<string>();
  const relativeSuffixes: string[] = [];

  for (const rawRule of excludeRoots) {
    const trimmed = rawRule.trim();
    if (!trimmed) continue;
    const expanded = expandTilde(trimmed);
    const hasSeparator = expanded.includes("/") || expanded.includes("\\");
    if (!hasSeparator && !WINDOWS_DRIVE_ONLY_RE.test(expanded)) {
      names.add(IS_WIN32 ? expanded.toLowerCase() : expanded);
      continue;
    }
    if (isAbsolute(expanded) || WINDOWS_ABS_RE.test(expanded) || WINDOWS_DRIVE_ONLY_RE.test(expanded)) {
      const normalized = normalizeScanRoot(expanded);
      if (normalized) absoluteKeys.add(canonicalPathKey(normalized));
      continue;
    }
    const posixRel = expanded.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
    if (posixRel) {
      relativeSuffixes.push(IS_WIN32 ? posixRel.toLowerCase() : posixRel);
    }
  }

  return { names, absoluteKeys, relativeSuffixes };
}

function isExcludedPath(
  absPath: string,
  entryName: string,
  rules: CompiledExcludeRules,
  includeOsSystemSkips: boolean
): boolean {
  const nameKey = IS_WIN32 ? entryName.toLowerCase() : entryName;
  if (rules.names.has(nameKey)) return true;
  if (includeOsSystemSkips && OS_SYSTEM_SKIP_DIRS.has(entryName.toLowerCase())) return true;

  const absKey = canonicalPathKey(absPath);
  if (rules.absoluteKeys.has(absKey)) return true;
  for (const excludedAbs of rules.absoluteKeys) {
    const prefix = excludedAbs.endsWith("\\") || excludedAbs.endsWith("/")
      ? excludedAbs
      : `${excludedAbs}${IS_WIN32 ? "\\" : "/"}`;
    const altPrefix = `${excludedAbs}/`;
    if (absKey.startsWith(prefix) || absKey.startsWith(altPrefix)) return true;
  }

  if (rules.relativeSuffixes.length > 0) {
    const normalizedPosix = absPath.replaceAll("\\", "/").replace(/\/+$/, "");
    const cmpPath = IS_WIN32 ? normalizedPosix.toLowerCase() : normalizedPosix;
    for (const rel of rules.relativeSuffixes) {
      if (cmpPath === rel || cmpPath.endsWith(`/${rel}`) || cmpPath.includes(`/${rel}/`)) {
        return true;
      }
    }
  }

  return false;
}

function safeChildDirs(
  dir: string,
  rules: CompiledExcludeRules,
  includeOsSystemSkips: boolean
): string[] {
  try {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".")) continue;
      const childPath = join(dir, entry.name);
      if (isExcludedPath(childPath, entry.name, rules, includeOsSystemSkips)) continue;
      out.push(childPath);
    }
    return out;
  } catch {
    return [];
  }
}

function shouldRecordEntry(
  entry: WorkspaceRegistryEntry | null,
  depth: number,
  hasExplicitRoots: boolean
): boolean {
  if (hasExplicitRoots) return true;
  if (depth > 0) return true;
  return (
    entry !== null &&
    (entry.planIds.length > 0 || entry.kind === "repo-hub")
  );
}

/**
 * Scan configured or auto-discovered OS roots using breadth-first traversal bounded by
 * `maxDepth` (default 6), `maxDirs` (default 5000), `scanTimeoutMs` (default 15000),
 * and `excludeRoots` (default: `node_modules`, `.git`, `dist`, `vendor`).
 */
export function scanOsWorkspaces(options?: ScanWorkspacesOptions): WorkspaceRegistry {
  const diskConfig =
    options?.configPath === null ? undefined : readWorkspaceConfig(options?.configPath);

  const explicitRoots = options?.scanRoots ?? options?.roots;
  const configuredRoots = explicitRoots && explicitRoots.length > 0
    ? explicitRoots
    : diskConfig && diskConfig.scanRoots.length > 0
      ? diskConfig.scanRoots
      : undefined;

  const hasExplicitRoots = Boolean(configuredRoots && configuredRoots.length > 0);
  const roots = configuredRoots ? dedupePaths(configuredRoots) : discoverCandidateRoots();
  const maxDepth = normalizePositiveInt(
    options?.maxDepth,
    diskConfig?.maxDepth ?? DEFAULT_MAX_DEPTH,
    0
  );
  const maxDirs = normalizePositiveInt(
    options?.maxDirs,
    diskConfig?.maxDirs ?? DEFAULT_MAX_DIRS,
    1
  );
  const scanTimeoutMs = normalizePositiveInt(
    options?.scanTimeoutMs ?? options?.maxTimeMs,
    diskConfig?.scanTimeoutMs ?? DEFAULT_SCAN_TIMEOUT_MS,
    1
  );
  const excludeRoots =
    options?.excludeRoots !== undefined
      ? (normalizeStringArray(options.excludeRoots) ?? [])
      : (diskConfig?.excludeRoots ?? [...DEFAULT_EXCLUDE_ROOTS]);
  const excludeRules = compileExcludeRules(excludeRoots);

  const deadline = Date.now() + scanTimeoutMs;
  const nowIso = new Date().toISOString();
  const byPath = new Map<string, WorkspaceRegistryEntry>();
  const visited = new Set<string>();
  const queue: Array<{ dir: string; depth: number }> = [];
  let visitedCount = 0;

  for (const root of roots) {
    if (!existsSync(root)) continue;
    const rootName = basename(root) || root;
    if (isExcludedPath(root, rootName, excludeRules, false)) continue;
    queue.push({ dir: root, depth: 0 });
  }

  let head = 0;
  while (head < queue.length && visitedCount < maxDirs && Date.now() < deadline) {
    const current = queue[head++]!;
    const abs = resolve(current.dir);
    const key = canonicalPathKey(abs);
    if (visited.has(key)) continue;
    visited.add(key);
    visitedCount++;

    const entry = classifyDir(abs, nowIso);
    if (entry && shouldRecordEntry(entry, current.depth, hasExplicitRoots)) {
      byPath.set(key, entry);
    }

    if (current.depth >= maxDepth) continue;
    const children = safeChildDirs(abs, excludeRules, !hasExplicitRoots);
    for (const child of children) {
      queue.push({ dir: child, depth: current.depth + 1 });
    }
  }

  const entries = [...byPath.values()].sort(
    (a, b) => b.score - a.score || a.path.localeCompare(b.path)
  );
  return { schemaVersion: "1.0.0", updatedAt: nowIso, entries };
}

export function saveRegistry(registry: WorkspaceRegistry, registryPath = defaultRegistryPath()): void {
  mkdirSync(resolve(registryPath, ".."), { recursive: true });
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
}

export function loadOrScanRegistry(
  options?: ScanWorkspacesOptions & {
    readonly registryPath?: string;
    readonly forceScan?: boolean;
  }
): WorkspaceRegistry {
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
  const scanned = scanOsWorkspaces(options);
  saveRegistry(scanned, path);
  return scanned;
}

export function registerWorkspacePath(
  repoRoot: string,
  registryPath = defaultRegistryPath()
): WorkspaceRegistryEntry | null {
  const abs = resolve(repoRoot);
  const nowIso = new Date().toISOString();
  const entry = classifyDir(abs, nowIso);
  if (!entry) return null;

  let existing: WorkspaceRegistry = { schemaVersion: "1.0.0", updatedAt: nowIso, entries: [] };
  if (existsSync(registryPath)) {
    try {
      const parsed = JSON.parse(readFileSync(registryPath, "utf8")) as WorkspaceRegistry;
      if (parsed && Array.isArray(parsed.entries)) existing = parsed;
    } catch {
      // Overwrite corrupted registry.
    }
  }

  const key = canonicalPathKey(abs);
  const filtered = existing.entries.filter((e) => canonicalPathKey(resolve(e.path)) !== key);
  const entries = [entry, ...filtered].sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  saveRegistry({ schemaVersion: "1.0.0", updatedAt: nowIso, entries }, registryPath);
  return entry;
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
