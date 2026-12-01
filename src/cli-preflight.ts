/**
 * `plan-taskos preflight` — pre-commit / pre-PR Brain impact & pitfall gate.
 *
 * Inspects changed files from Git (or explicit paths), runs a 2-hop blast
 * radius query against the Knowledge Graph, and recalls overlapping active
 * episodic pitfalls before code lands.
 */

import { spawnSync } from "node:child_process";
import type { BrainStorageDriver } from "./brain/storage.js";
import { queryBlastRadiusImpact } from "./brain/knowledge-graph.js";
import { recallPitfallsForPaths } from "./brain/episodic-memory.js";
import type { TaskRow } from "./brain/kg-rows.js";
import type { PitfallMatch } from "./brain/em-types.js";
import type { ParsedArgs } from "./cli.js";

export interface PreflightOptions {
  readonly files?: readonly string[];
  readonly maxDepth?: number;
  readonly strict?: boolean;
}

export interface PreflightResult {
  readonly ok: boolean;
  readonly changedFiles: readonly string[];
  readonly impactedTasks: readonly (TaskRow & { readonly depth: number })[];
  readonly criticalPathNodes: readonly (TaskRow & { readonly depth: number })[];
  readonly pitfalls: readonly PitfallMatch[];
  readonly warnings: readonly string[];
}

function normalizeGitPath(rawPath: string): string {
  const unquoted = rawPath.trim().replace(/^"|"$/g, "");
  return unquoted.replace(/\\/g, "/");
}

function parsePorcelainLine(line: string): string | null {
  if (line.length < 4) return null;
  const body = line.slice(3).trim();
  const arrowIdx = body.lastIndexOf(" -> ");
  const target = arrowIdx >= 0 ? body.slice(arrowIdx + 4) : body;
  const normalized = normalizeGitPath(target);
  return normalized.length > 0 ? normalized : null;
}

function detectChangedFilesFromGit(repoRoot: string): string[] {
  const files = new Set<string>();
  const status = spawnSync("git", ["status", "--porcelain"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (status.status === 0 && status.stdout) {
    for (const line of status.stdout.split(/\r?\n/)) {
      const parsed = parsePorcelainLine(line);
      if (parsed) files.add(parsed);
    }
  }
  const diff = spawnSync("git", ["diff", "--name-only"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (diff.status === 0 && diff.stdout) {
    for (const line of diff.stdout.split(/\r?\n/)) {
      const normalized = normalizeGitPath(line);
      if (normalized) files.add(normalized);
    }
  }
  return [...files].sort();
}

/**
 * Evaluates modified files against Knowledge Graph blast radius & episodic pitfalls.
 */
export function runPreflightCheck(
  store: BrainStorageDriver,
  repoRoot: string,
  opts: PreflightOptions = {},
): PreflightResult {
  const changedFiles = (
    opts.files && opts.files.length > 0
      ? opts.files.map(normalizeGitPath).filter(Boolean)
      : detectChangedFilesFromGit(repoRoot)
  );
  const maxDepth = opts.maxDepth ?? 4;

  const impactedByUrn = new Map<string, TaskRow & { readonly depth: number }>();
  const criticalByUrn = new Map<string, TaskRow & { readonly depth: number }>();

  for (const file of changedFiles) {
    const impact = queryBlastRadiusImpact(store, file, maxDepth);
    for (const task of impact.impactedTasks) {
      const prev = impactedByUrn.get(task.urn);
      if (!prev || task.depth < prev.depth) impactedByUrn.set(task.urn, task);
    }
    for (const crit of impact.criticalPathNodes) {
      const prev = criticalByUrn.get(crit.urn);
      if (!prev || crit.depth < prev.depth) criticalByUrn.set(crit.urn, crit);
    }
  }

  const impactedTasks = [...impactedByUrn.values()];
  const criticalPathNodes = [...criticalByUrn.values()];
  const pitfalls = changedFiles.length > 0 ? recallPitfallsForPaths(store, changedFiles, 10) : [];

  const warnings: string[] = [];
  if (criticalPathNodes.length > 0) {
    warnings.push(
      `Critical-path tasks impacted: ${criticalPathNodes.map((n) => n.code).join(", ")}`,
    );
  }
  for (const p of pitfalls) {
    warnings.push(`Pitfall [${p.kind}] ${p.summary}`);
  }

  const strict = Boolean(opts.strict);
  const hasStrictBlockers = criticalPathNodes.length > 0 || pitfalls.length > 0;
  return {
    ok: !(strict && hasStrictBlockers),
    changedFiles,
    impactedTasks,
    criticalPathNodes,
    pitfalls,
    warnings,
  };
}

function formatPreflightText(res: PreflightResult): string {
  const lines = [
    `Preflight (Cek Rautan): ${res.ok ? "PASS" : "BLOCKED"} · ${res.changedFiles.length} file disentuh, ` +
      `${res.impactedTasks.length} tugas kena imbas, ${res.criticalPathNodes.length} jalur kritis, ` +
      `${res.pitfalls.length} jebakan lama`,
  ];
  for (const warning of res.warnings) {
    lines.push(`  ! ${warning}`);
  }
  return lines.join("\n");
}

export async function cmdPreflight(
  repoRoot: string,
  args: ParsedArgs,
  store: BrainStorageDriver,
  json: boolean,
): Promise<void> {
  const rawDepth = args.flags.depth;
  const maxDepth = typeof rawDepth === "string" ? Number.parseInt(rawDepth, 10) || 4 : 4;
  const files = args.positional.length > 0 ? args.positional : undefined;
  const result = runPreflightCheck(store, repoRoot, {
    files,
    maxDepth,
    strict: Boolean(args.flags.strict),
  });

  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatPreflightText(result)}\n`);
  }
  if (!result.ok) {
    process.exit(1);
  }
}
