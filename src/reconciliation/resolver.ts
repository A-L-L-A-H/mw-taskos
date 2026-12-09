/**
 * ADR-007 — Policy-bounded conflict resolution.
 *
 * The resolver consumes `ReconciliationFinding[]` produced by `reconcilePlan`
 * and applies only the repairs a `ResolutionPolicy` explicitly enables.
 * Dry-run is the default: no repair is applied until an operator passes
 * `--apply`.
 *
 * This module holds the policy schema and its loader. The repair engine
 * lives in the same file and is added by a later task in this plan.
 */

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { canonicalJson, sha256Hex } from "../core/redaction.js";
import type { ReconciliationFinding, ReconciliationReport } from "./index.js";
import type { ProofEnvelope } from "../core/types.js";

export const RESOLUTION_POLICY_SCHEMA_VERSION = "1.0.0";

/** Planes that are refreshed by re-rendering from the git_spec authority. */
export type RefreshablePlane = "markdown" | "taskos_v2" | "swarm";

/** Strategy group per conflict class. Each group is independently toggleable. */
export interface ResolutionPolicy {
  readonly schema_version: typeof RESOLUTION_POLICY_SCHEMA_VERSION;
  readonly strategies: {
    /** git_spec drift on a projection plane: re-render the projection. */
    readonly gitSpecToProjection: {
      readonly enabled: boolean;
      readonly planes: readonly RefreshablePlane[];
    };
    /** ORM changed on git_spec-owned fields: CAS POST /plan-sync. */
    readonly ormChanged: {
      readonly enabled: boolean;
      /** I4: refuse to write when the Git working tree is dirty. */
      readonly requireCleanTree: boolean;
    };
    /** ORM status_drift on brain-owned fields: refresh Brain metadata only. */
    readonly ormStatusDrift: {
      readonly enabled: boolean;
    };
    /** ORM tombstone: never auto-delete. Action is fixed to "triage". */
    readonly ormTombstone: {
      readonly enabled: false;
      readonly action: "triage";
    };
    /** Unknown projection: escalate. Action is fixed to "triage". */
    readonly ormAdded: {
      readonly enabled: false;
      readonly action: "triage";
    };
    /** GitHub duplicate managed markers: consolidate, preserving notes. */
    readonly githubConflict: {
      readonly enabled: boolean;
    };
    /** GitHub closed issue with drift: reopen or escalate. */
    readonly githubNeedsTriage: {
      readonly enabled: boolean;
      readonly action: "reopen" | "escalate";
    };
    /** Cross-plane authority violation: escalate only, never auto-fix. */
    readonly unauthorizedPlane: {
      readonly enabled: false;
    };
  };
  readonly defaults: {
    /** True means every repair is reported but not written. */
    readonly dryRun: boolean;
    /** Maximum number of repairs applied in one run. */
    readonly maxBatch: number;
  };
}

/**
 * Conservative default: only projection refresh is enabled. Tombstones,
 * unknown projections and cross-plane violations are escalation-only by
 * construction, so their `enabled` fields are typed as literal `false`.
 */
export const DEFAULT_RESOLUTION_POLICY: ResolutionPolicy = Object.freeze({
  schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
  strategies: Object.freeze({
    gitSpecToProjection: Object.freeze({
      enabled: true,
      planes: Object.freeze(["markdown", "taskos_v2", "swarm"] as const),
    }),
    ormChanged: Object.freeze({ enabled: false, requireCleanTree: true }),
    ormStatusDrift: Object.freeze({ enabled: false }),
    ormTombstone: Object.freeze({ enabled: false, action: "triage" as const }),
    ormAdded: Object.freeze({ enabled: false, action: "triage" as const }),
    githubConflict: Object.freeze({ enabled: false }),
    githubNeedsTriage: Object.freeze({ enabled: false, action: "escalate" as const }),
    unauthorizedPlane: Object.freeze({ enabled: false }),
  }),
  defaults: Object.freeze({ dryRun: true, maxBatch: 5 }),
}) as ResolutionPolicy;

export class ResolutionPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResolutionPolicyError";
  }
}

const REFRESHABLE_PLANES: readonly RefreshablePlane[] = ["markdown", "taskos_v2", "swarm"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireBoolean(
  source: Record<string, unknown>,
  path: string,
  fallback: boolean
): boolean {
  const value = source[path];
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new ResolutionPolicyError(`policy field ${path} must be a boolean`);
  }
  return value;
}

function parseStrategies(
  raw: unknown,
  fallback: ResolutionPolicy["strategies"]
): ResolutionPolicy["strategies"] {
  if (raw === undefined) return fallback;
  if (!isRecord(raw)) throw new ResolutionPolicyError("policy field strategies must be an object");

  const gitSpecToProjectionRaw = isRecord(raw.gitSpecToProjection) ? raw.gitSpecToProjection : {};
  const planesRaw = gitSpecToProjectionRaw.planes;
  const planes: RefreshablePlane[] = Array.isArray(planesRaw)
    ? planesRaw.filter((p): p is RefreshablePlane =>
        typeof p === "string" && (REFRESHABLE_PLANES as readonly string[]).includes(p)
      )
    : [...fallback.gitSpecToProjection.planes];

  const ormChangedRaw = isRecord(raw.ormChanged) ? raw.ormChanged : {};
  const ormStatusDriftRaw = isRecord(raw.ormStatusDrift) ? raw.ormStatusDrift : {};
  const githubConflictRaw = isRecord(raw.githubConflict) ? raw.githubConflict : {};
  const githubNeedsTriageRaw = isRecord(raw.githubNeedsTriage) ? raw.githubNeedsTriage : {};

  const needsTriageAction = githubNeedsTriageRaw.action;
  if (needsTriageAction !== undefined && needsTriageAction !== "reopen" && needsTriageAction !== "escalate") {
    throw new ResolutionPolicyError(
      'policy field strategies.githubNeedsTriage.action must be "reopen" or "escalate"'
    );
  }

  return Object.freeze({
    gitSpecToProjection: Object.freeze({
      enabled: requireBoolean(gitSpecToProjectionRaw, "enabled", fallback.gitSpecToProjection.enabled),
      planes: Object.freeze(planes),
    }),
    ormChanged: Object.freeze({
      enabled: requireBoolean(ormChangedRaw, "enabled", fallback.ormChanged.enabled),
      requireCleanTree: requireBoolean(
        ormChangedRaw,
        "requireCleanTree",
        fallback.ormChanged.requireCleanTree
      ),
    }),
    ormStatusDrift: Object.freeze({
      enabled: requireBoolean(ormStatusDriftRaw, "enabled", fallback.ormStatusDrift.enabled),
    }),
    // Tombstones, unknown projections and cross-plane violations are
    // escalation-only. A policy file cannot turn these on.
    ormTombstone: fallback.ormTombstone,
    ormAdded: fallback.ormAdded,
    unauthorizedPlane: fallback.unauthorizedPlane,
    githubConflict: Object.freeze({
      enabled: requireBoolean(githubConflictRaw, "enabled", fallback.githubConflict.enabled),
    }),
    githubNeedsTriage: Object.freeze({
      enabled: requireBoolean(
        githubNeedsTriageRaw,
        "enabled",
        fallback.githubNeedsTriage.enabled
      ),
      action: (needsTriageAction ?? fallback.githubNeedsTriage.action) as "reopen" | "escalate",
    }),
  });
}

/** Validate a parsed policy object and fill in defaults for absent fields. */
export function parseResolutionPolicy(raw: unknown): ResolutionPolicy {
  if (!isRecord(raw)) {
    throw new ResolutionPolicyError("policy must be a JSON object");
  }
  const schemaVersion = raw.schema_version;
  if (schemaVersion !== RESOLUTION_POLICY_SCHEMA_VERSION) {
    throw new ResolutionPolicyError(
      `policy schema_version must be "${RESOLUTION_POLICY_SCHEMA_VERSION}", got ${JSON.stringify(schemaVersion)}`
    );
  }

  const defaultsRaw = isRecord(raw.defaults) ? raw.defaults : {};
  const dryRun = requireBoolean(defaultsRaw, "dryRun", DEFAULT_RESOLUTION_POLICY.defaults.dryRun);
  const maxBatchRaw = defaultsRaw.maxBatch;
  const maxBatch =
    maxBatchRaw === undefined
      ? DEFAULT_RESOLUTION_POLICY.defaults.maxBatch
      : typeof maxBatchRaw === "number" && Number.isInteger(maxBatchRaw) && maxBatchRaw > 0
        ? maxBatchRaw
        : (() => {
            throw new ResolutionPolicyError("policy field defaults.maxBatch must be a positive integer");
          })();

  return Object.freeze({
    schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
    strategies: parseStrategies(raw.strategies, DEFAULT_RESOLUTION_POLICY.strategies),
    defaults: Object.freeze({ dryRun, maxBatch }),
  }) as ResolutionPolicy;
}

/** Candidate policy file locations, in search order. */
export function resolutionPolicyPaths(repoRoot: string, planId?: string): string[] {
  const paths: string[] = [];
  if (planId) {
    paths.push(join(resolve(repoRoot), ".plan", planId, "resolution-policy.json"));
  }
  paths.push(join(resolve(repoRoot), "resolution-policy.json"));
  paths.push(join(resolve(repoRoot), ".plan", "resolution-policy.json"));
  paths.push(join(homedir(), ".plan-taskos", "resolution-policy.json"));
  return paths.filter((p, idx) => paths.indexOf(p) === idx);
}

/**
 * Load the resolution policy for a repository.
 *
 * Searches the plan directory, then the repository root, then the user home.
 * Returns the default policy when no file exists. Throws
 * `ResolutionPolicyError` when a file exists but is invalid — a malformed
 * policy must not silently fall back to the default.
 */
export async function loadResolutionPolicy(
  repoRoot: string,
  planId?: string
): Promise<ResolutionPolicy> {
  const candidates = resolutionPolicyPaths(repoRoot, planId);
  for (const path of candidates) {
    let content: string;
    try {
      content = await readFile(path, "utf8");
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      throw new ResolutionPolicyError(
        `policy file ${path} is not valid JSON: ${(error as Error).message}`
      );
    }
    try {
      return parseResolutionPolicy(parsed);
    } catch (error) {
      throw new ResolutionPolicyError(`policy file ${path} is invalid: ${(error as Error).message}`);
    }
  }
  return DEFAULT_RESOLUTION_POLICY;
}

// ---------------------------------------------------------------------------
// Proof trail
// ---------------------------------------------------------------------------

export type ResolutionStatus = "applied" | "skipped" | "escalated";

/** One repair attempt, recorded whether or not it was applied. */
export interface ResolutionProof {
  readonly schema_version: typeof RESOLUTION_POLICY_SCHEMA_VERSION;
  readonly finding: ReconciliationFinding;
  /** Strategy identifier, e.g. "gitSpecToProjection:markdown". */
  readonly strategy: string;
  readonly status: ResolutionStatus;
  /** Hash of the plane state before the repair. */
  readonly before_hash: string;
  /** Hash of the plane state after the repair; equal to before when skipped. */
  readonly after_hash: string;
  readonly proof_envelope?: ProofEnvelope;
  /** `base_rev` used for an ORM compare-and-swap write. */
  readonly cas_base_rev?: string;
  /** Outcome of the ORM compare-and-swap write. */
  readonly cas_result?: "ok" | "409_conflict";
  readonly message: string;
}

export interface ResolutionReport {
  readonly schema_version: typeof RESOLUTION_POLICY_SCHEMA_VERSION;
  readonly plan_id: string;
  readonly generated_at: string;
  readonly policy_hash: string;
  readonly dry_run: boolean;
  readonly proofs: readonly ResolutionProof[];
  readonly summary: {
    readonly applied: number;
    readonly skipped: number;
    readonly escalated: number;
    readonly errors: number;
  };
  /** True when nothing was escalated and nothing errored. */
  readonly clean: boolean;
}

// ---------------------------------------------------------------------------
// Resolution engine
// ---------------------------------------------------------------------------

export interface ResolveFindingsOptions {
  /** When true, no repair is written — proofs report `skipped` instead. */
  readonly dryRun?: boolean;
  /**
   * Applied when a `gitSpecToProjection` strategy actually re-renders a
   * projection. Omitted means dry-run or an escalation path.
   */
  readonly apply?: (proof: ResolutionProof, finding: ReconciliationFinding) => Promise<ResolutionProof>;
}

function hashPlaneState(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

function classifyStrategy(finding: ReconciliationFinding, policy: ResolutionPolicy): string | null {
  // Cross-plane authority violation: escalation-only, any plane.
  if (finding.status === "unauthorized") return "unauthorizedPlane";

  switch (finding.plane) {
    case "markdown":
    case "taskos_v2":
    case "swarm":
      return policy.strategies.gitSpecToProjection.planes.includes(
        finding.plane as RefreshablePlane
      ) && policy.strategies.gitSpecToProjection.enabled
        ? `gitSpecToProjection:${finding.plane}`
        : null;
    case "orm": {
      if (finding.status === "conflict") return "ormTombstone";
      if (finding.status === "added") return "ormAdded";
      if (finding.status === "stale") return "ormStatusDrift";
      if (finding.status === "changed") return "ormChanged";
      return null;
    }
    case "github": {
      if (finding.status === "conflict") return "githubConflict";
      if (finding.needs_triage) return "githubNeedsTriage";
      return null;
    }
    default:
      return finding.needs_triage ? "unauthorizedPlane" : null;
  }
}

/**
 * Apply the policy to reconciliation findings and emit one `ResolutionProof`
 * per finding. Dry-run is the default: nothing is written and every proof
 * reports `skipped` with `before_hash === after_hash`.
 *
 * Escalation-only strategies (tombstones, unknown projections, cross-plane
 * violations) always emit `escalated` regardless of policy flags.
 */
export async function resolveFindings(
  planId: string,
  findings: readonly ReconciliationFinding[],
  policy: ResolutionPolicy,
  options: ResolveFindingsOptions = {}
): Promise<ResolutionReport> {
  const dryRun = options.dryRun ?? policy.defaults.dryRun;
  const proofs: ResolutionProof[] = [];
  const startedAt = new Date().toISOString();
  let applied = 0;
  let skipped = 0;
  let escalated = 0;
  let errors = 0;
  let batch = 0;

  for (const finding of findings) {
    if (finding.status === "in_sync") {
      skipped += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy: "none",
        status: "skipped",
        before_hash: hashPlaneState(finding),
        after_hash: hashPlaneState(finding),
        message: "finding is in_sync; nothing to repair",
      });
      continue;
    }

    const strategy = classifyStrategy(finding, policy);
    const before = hashPlaneState(finding.expected ?? finding.observed ?? null);

    // Escalation-only classes: never repaired, never policy-toggleable.
    if (strategy === "ormTombstone" || strategy === "ormAdded" || strategy === "unauthorizedPlane") {
      escalated += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy,
        status: "escalated",
        before_hash: before,
        after_hash: before,
        message: `${strategy} is escalation-only by policy; human triage required`,
      });
      continue;
    }

    if (!strategy) {
      skipped += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy: "none",
        status: "skipped",
        before_hash: before,
        after_hash: before,
        message: "no strategy enabled for this finding class",
      });
      continue;
    }

    if (dryRun) {
      skipped += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy,
        status: "skipped",
        before_hash: before,
        after_hash: before,
        message: `dry-run: repair "${strategy}" would run; pass --apply to write it`,
      });
      continue;
    }

    if (batch >= policy.defaults.maxBatch) {
      skipped += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy,
        status: "skipped",
        before_hash: before,
        after_hash: before,
        message: `maxBatch (${policy.defaults.maxBatch}) reached; rerun to continue`,
      });
      continue;
    }

    if (!options.apply) {
      skipped += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy,
        status: "skipped",
        before_hash: before,
        after_hash: before,
        message: "no apply handler wired for this strategy in this run",
      });
      continue;
    }

    try {
      const proof = await options.apply(
        {
          schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
          finding,
          strategy,
          status: "applied",
          before_hash: before,
          after_hash: before,
          message: "",
        },
        finding
      );
      batch += 1;
      if (proof.status === "applied") applied += 1;
      else if (proof.status === "escalated") escalated += 1;
      else skipped += 1;
      proofs.push(proof);
    } catch (error) {
      errors += 1;
      proofs.push({
        schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
        finding,
        strategy,
        status: "escalated",
        before_hash: before,
        after_hash: before,
        message: `apply failed: ${(error as Error).message}`,
      });
    }
  }

  return {
    schema_version: RESOLUTION_POLICY_SCHEMA_VERSION,
    plan_id: planId,
    generated_at: startedAt,
    policy_hash: sha256Hex(canonicalJson(policy)),
    dry_run: dryRun,
    proofs: Object.freeze(proofs),
    summary: { applied, skipped, escalated, errors },
    clean: escalated === 0 && errors === 0,
  };
}

/**
 * True when the Git working tree has no unstaged or staged changes (I4 guard).
 * A dirty tree refuses ORM writes that would clobber local work.
 */
export function isGitWorkingTreeClean(repoRoot: string): boolean {
  try {
    const out = execFileSync("git", ["-C", repoRoot, "status", "--porcelain"], {
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.trim().length === 0;
  } catch {
    // Cannot determine cleanliness — treat as dirty to stay fail-closed.
    return false;
  }
}

export type { ReconciliationFinding, ReconciliationReport };
