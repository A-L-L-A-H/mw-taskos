/**
 * Centralized Workspace Policy Resolver (`PROP-08`).
 *
 * Merges safe defaults <- `~/.plan-taskos/policy.json` <- `<repoRoot>/.plan/policy.json`
 * with strict clamping so scattered hardcoded TTLs & concurrency caps live in one place.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface WorkspacePolicy {
  readonly leaseTtlSec: number;
  readonly maxParallel: number;
  readonly autoReapEnabled: boolean;
  readonly autoReapIntervalSec: number;
  readonly autoSleepEnabled: boolean;
  readonly autoSleepMinEpisodes: number;
  readonly strictPreflight: boolean;
}

export interface PolicyResolution {
  readonly policy: WorkspacePolicy;
  readonly sources: readonly string[];
  readonly warnings: readonly string[];
}

export const DEFAULT_WORKSPACE_POLICY: WorkspacePolicy = {
  leaseTtlSec: 900,
  maxParallel: 3,
  autoReapEnabled: true,
  autoReapIntervalSec: 60,
  autoSleepEnabled: true,
  autoSleepMinEpisodes: 20,
  strictPreflight: false,
};

function clampInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  field: string,
  warnings: string[],
): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    warnings.push(`policy.${field}: expected number, using default ${fallback}`);
    return fallback;
  }
  const rounded = Math.trunc(raw);
  if (rounded < min || rounded > max) {
    const clamped = Math.max(min, Math.min(max, rounded));
    warnings.push(`policy.${field}: ${rounded} out of bounds [${min}..${max}], clamped to ${clamped}`);
    return clamped;
  }
  return rounded;
}

function readBool(
  raw: unknown,
  fallback: boolean,
  field: string,
  warnings: string[],
): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw !== "boolean") {
    warnings.push(`policy.${field}: expected boolean, using default ${String(fallback)}`);
    return fallback;
  }
  return raw;
}

function readPolicyLayer(
  filePath: string,
  sources: string[],
  warnings: string[],
): Partial<Record<string, unknown>> {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      warnings.push(`${filePath}: root must be a JSON object`);
      return {};
    }
    sources.push(filePath);
    return parsed as Record<string, unknown>;
  } catch (err) {
    warnings.push(`${filePath}: invalid JSON (${err instanceof Error ? err.message : "parse error"})`);
    return {};
  }
}

export function loadWorkspacePolicy(
  repoRoot?: string,
  options: { readonly userHomeDir?: string } = {},
): PolicyResolution {
  const sources: string[] = [];
  const warnings: string[] = [];
  const home = options.userHomeDir ?? homedir();

  const userLayer = readPolicyLayer(join(home, ".plan-taskos", "policy.json"), sources, warnings);
  const repoLayer = repoRoot
    ? readPolicyLayer(join(repoRoot, ".plan", "policy.json"), sources, warnings)
    : {};

  const merged: Record<string, unknown> = { ...userLayer, ...repoLayer };
  const policy: WorkspacePolicy = {
    leaseTtlSec: clampInt(merged.leaseTtlSec, DEFAULT_WORKSPACE_POLICY.leaseTtlSec, 60, 86_400, "leaseTtlSec", warnings),
    maxParallel: clampInt(merged.maxParallel, DEFAULT_WORKSPACE_POLICY.maxParallel, 1, 24, "maxParallel", warnings),
    autoReapEnabled: readBool(merged.autoReapEnabled, DEFAULT_WORKSPACE_POLICY.autoReapEnabled, "autoReapEnabled", warnings),
    autoReapIntervalSec: clampInt(
      merged.autoReapIntervalSec,
      DEFAULT_WORKSPACE_POLICY.autoReapIntervalSec,
      10,
      3_600,
      "autoReapIntervalSec",
      warnings,
    ),
    autoSleepEnabled: readBool(merged.autoSleepEnabled, DEFAULT_WORKSPACE_POLICY.autoSleepEnabled, "autoSleepEnabled", warnings),
    autoSleepMinEpisodes: clampInt(
      merged.autoSleepMinEpisodes,
      DEFAULT_WORKSPACE_POLICY.autoSleepMinEpisodes,
      5,
      500,
      "autoSleepMinEpisodes",
      warnings,
    ),
    strictPreflight: readBool(merged.strictPreflight, DEFAULT_WORKSPACE_POLICY.strictPreflight, "strictPreflight", warnings),
  };

  return { policy, sources, warnings };
}
