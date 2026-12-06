import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadPlanBundle } from "../core/loader.js";
import {
  projectBundleToTaskosV2,
  type TaskosV2Projection,
  type TaskosV2Task,
} from "../adapters/taskos-v2.adapter.js";
import { planMarkdownAdapter } from "../adapters/plan-md.adapter.js";
import {
  planGitHubOperations,
  type GitHubIssue,
  type GitHubTransport,
} from "../adapters/github.adapter.js";
import {
  buildPlanSyncPayload,
  computePlanSyncDiff,
  readOrmPlanSyncSnapshotFile,
  type OrmPlanSyncPayload,
  type OrmPlanSyncEnvelope,
  type PlanSyncDiffChange,
  unwrapOrmPlanSyncPayload,
} from "../adapters/orm-http.adapter.js";
import {
  exportSwarmWaveManifest,
  type SwarmWaveManifest,
} from "../adapters/swarm.adapter.js";
import type { BrainStorageDriver } from "../brain/storage.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../core/types.js";

export type ReconciliationStatus =
  | "in_sync"
  | "missing"
  | "added"
  | "changed"
  | "stale"
  | "conflict"
  | "unreadable"
  | "unauthorized";

export interface ReconciliationFinding {
  readonly status: ReconciliationStatus;
  readonly plane:
    "git_spec" | "taskos_v2" | "markdown" | "github" | "orm" | "swarm";
  readonly plan_id: string;
  readonly task_urn?: string;
  readonly task_code?: string;
  readonly expected?: unknown;
  readonly observed?: unknown;
  readonly authority: string;
  readonly needs_triage: boolean;
  readonly safe_action: "none" | "inspect" | "refresh" | "triage";
  readonly source?: string;
  readonly expected_hash?: string;
  readonly observed_hash?: string;
  readonly changes?: readonly PlanSyncDiffChange[];
  readonly message: string;
}

export interface ReconciliationReport {
  readonly schema_version: "1.0.0";
  readonly plan_id: string;
  readonly source_path: string;
  readonly generated_at: string;
  readonly targets: readonly string[];
  readonly findings: readonly ReconciliationFinding[];
  readonly summary: Readonly<Record<ReconciliationStatus, number>>;
  readonly clean: boolean;
  readonly noop: boolean;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function taskMap(tasks: readonly PlanTaskIR[]): Map<string, PlanTaskIR> {
  return new Map(tasks.map((task) => [task.urn, task]));
}

function projectedTaskMap(
  projection: TaskosV2Projection,
): Map<string, TaskosV2Task> {
  return new Map(
    projection.tasks.map((task) => [task.metadata.plan_urn, task]),
  );
}

function compareTask(
  expected: PlanTaskIR,
  observed: TaskosV2Task,
  planId: string,
): ReconciliationFinding {
  const expectedShape = {
    code: expected.code,
    title: expected.title,
    status: expected.lifecycle.status,
    dependsOn: [...expected.graph.depends_on].sort(),
  };
  const observedShape = {
    code: observed.code,
    title: observed.title,
    status: observed.status,
    dependsOn: [...observed.dependsOn].sort(),
  };
  const expectedHash = hash(expectedShape);
  const observedHash = hash(observedShape);
  const same = expectedHash === observedHash;
  return {
    status: same ? "in_sync" : "changed",
    plane: "taskos_v2",
    plan_id: planId,
    task_urn: expected.urn,
    task_code: expected.code,
    expected: expectedShape,
    observed: observedShape,
    authority: "git_spec for title/status/dependencies",
    needs_triage: false,
    safe_action: same ? "none" : "refresh",
    expected_hash: expectedHash,
    observed_hash: observedHash,
    message: same
      ? "TaskOS v2 projection matches canonical task"
      : "TaskOS v2 projection differs from canonical task",
  };
}

export interface ReconciliationReaders {
  readonly markdownPlanRoot?: string;
  readonly github?: {
    readonly transport: GitHubTransport;
    readonly repoId: string;
    readonly issues?: readonly GitHubIssue[];
  };
  readonly ormSnapshot?: OrmPlanSyncPayload;
  /**
   * Optional local ORM plan-sync snapshot file (read-only). Used when no live
   * ORM endpoint is reachable so `sync --target orm --check` can still produce
   * a real diff instead of a synthetic empty one.
   */
  readonly ormSnapshotFile?: string;
  readonly swarm?: {
    readonly store: BrainStorageDriver;
    readonly waveId?: string;
    readonly maxParallel?: number;
  };
}

function diffPlaneFinding(
  plane: ReconciliationFinding["plane"],
  planId: string,
  changed: readonly string[],
  sourcePath: string,
  contentHash: string,
  changedMsg: string,
): ReconciliationFinding {
  return {
    status: changed.length ? "changed" : "in_sync",
    plane,
    plan_id: planId,
    authority: "git_spec",
    needs_triage: false,
    safe_action: changed.length ? "refresh" : "none",
    source: String(changed[0] ?? sourcePath),
    expected_hash: contentHash,
    message: changed.length
      ? changedMsg
      : `${plane} snapshot matches canonical plan`,
  };
}

async function reconcileMarkdown(
  bundle: LoadedPlanBundle,
  planId: string,
  readers: ReconciliationReaders | undefined,
  repoRoot: string,
): Promise<ReconciliationFinding> {
  const planRoot = readers?.markdownPlanRoot ?? repoRoot;
  const diff = await planMarkdownAdapter.planSync(bundle, {
    planRoot,
    checkOnly: true,
  });
  return diffPlaneFinding(
    "markdown",
    planId,
    diff.changed.map((item) => String(item)),
    planRoot,
    diff.content_hash,
    "Markdown projection differs from canonical plan",
  );
}

function missingReaderFinding(
  plane: ReconciliationFinding["plane"],
  planId: string,
  message: string,
): ReconciliationFinding {
  return {
    status: "unreadable",
    plane,
    plan_id: planId,
    authority: "git_spec",
    needs_triage: true,
    safe_action: "triage",
    message,
  };
}

async function reconcileGithub(
  bundle: LoadedPlanBundle,
  planId: string,
  reader: NonNullable<ReconciliationReaders["github"]>,
): Promise<ReconciliationFinding[]> {
  const issues =
    reader.issues ??
    (await reader.transport.listIssues({ labels: ["plan-taskos"] }));
  const ops = planGitHubOperations({
    bundle,
    context: { repoId: reader.repoId, foldMode: "task" },
    remoteIssues: issues,
  });
  const findings: ReconciliationFinding[] = [];
  for (const op of ops) {
    const conflicting =
      op.operation === "conflict" || op.operation === "needs-triage";
    const noop = op.operation === "noop";
    findings.push({
      status: noop ? "in_sync" : conflicting ? "conflict" : "changed",
      plane: "github",
      plan_id: planId,
      task_code: op.key,
      authority: "git_spec",
      needs_triage: conflicting,
      safe_action: noop ? "none" : "refresh",
      message: `GitHub operation: ${op.operation}`,
    });
  }
  return findings;
}

function reconcileOrmPresent(
  bundle: LoadedPlanBundle,
  planId: string,
  observed: OrmPlanSyncPayload,
): ReconciliationFinding[] {
  const expected = buildPlanSyncPayload(bundle);
  const diff = computePlanSyncDiff(expected, observed);
  if (diff.clean) {
    return [
      {
        status: "in_sync",
        plane: "orm",
        plan_id: planId,
        authority: "git_spec",
        needs_triage: false,
        safe_action: "none",
        expected_hash: hash(expected),
        observed_hash: hash(observed),
        changes: [],
        message: "ORM snapshot matches canonical plan",
      },
    ];
  }

  return diff.changes.map((change): ReconciliationFinding => {
    const status: ReconciliationStatus =
      change.change_type === "added"
        ? "missing"
        : change.change_type === "tombstoned"
          ? "conflict"
          : change.change_type === "status_drift"
            ? "stale"
            : "changed";
    const needsTriage = change.change_type === "tombstoned";
    return {
      status,
      plane: "orm",
      plan_id: planId,
      task_urn: change.external_ref,
      task_code: change.code,
      expected: change.expected,
      observed: change.observed,
      authority:
        change.change_type === "status_drift"
          ? "brain for work_status/attempts/model_tier"
          : "git_spec for title/depends_on/scope_json/delivery_stage",
      needs_triage: needsTriage,
      safe_action: needsTriage ? "triage" : "refresh",
      expected_hash: diff.content_hash,
      observed_hash: hash(observed),
      changes: [change],
      message: `ORM ${change.kind} ${change.code} ${change.change_type}: ${change.fields.join(", ")}`,
    };
  });
}

function reconcileSwarmPresent(
  bundle: LoadedPlanBundle,
  planId: string,
  reader: NonNullable<ReconciliationReaders["swarm"]>,
): ReconciliationFinding {
  const snapshot: SwarmWaveManifest = exportSwarmWaveManifest(
    reader.store,
    bundle,
    reader,
  );
  return {
    status: "in_sync",
    plane: "swarm",
    plan_id: planId,
    authority: "git_spec",
    needs_triage: false,
    safe_action: "none",
    observed: snapshot,
    observed_hash: hash(snapshot),
    message: "Swarm frontier snapshot loaded",
  };
}

/**
 * Read-only ORM reconcile diff for a single plan.
 *
 * Compares the canonical Git spec (loaded from `repoRoot`) against an observed
 * ORM plan-sync snapshot and returns only the ORM-plane findings. No writes are
 * performed against either the ORM, the Brain, or the Git working tree.
 *
 * @param repoRoot Repository root containing the canonical plan bundle.
 * @param planId Plan identifier (e.g. `roadmap`).
 * @param observed ORM plan-sync snapshot (raw payload or `{ success, data }` envelope).
 */
export async function reconcileOrmDiff(
  repoRoot: string,
  planId: string,
  observed: OrmPlanSyncPayload | OrmPlanSyncEnvelope,
): Promise<ReconciliationFinding[]> {
  const bundle = await loadPlanBundle(repoRoot, planId);
  if (!bundle) throw new Error(`plan not found: ${planId}`);

  const normalized = unwrapOrmPlanSyncPayload(observed);
  return reconcileOrmPresent(bundle, planId, normalized);
}

export async function reconcilePlan(
  repoRoot: string,
  planId: string,
  options: {
    readonly targets?: readonly string[];
    readonly readers?: ReconciliationReaders;
  } = {},
): Promise<ReconciliationReport> {
  const targets = options.targets?.length
    ? options.targets
    : ["local", "taskos"];
  let bundle: LoadedPlanBundle;
  try {
    const loaded = await loadPlanBundle(repoRoot, planId);
    if (!loaded) throw new Error(`plan not found: ${planId}`);
    bundle = loaded;
  } catch (error) {
    const finding: ReconciliationFinding = {
      status: "unreadable",
      plane: "git_spec",
      plan_id: planId,
      authority: "git_spec",
      needs_triage: true,
      safe_action: "triage",
      message: (error as Error).message,
    };
    return makeReport(planId, repoRoot, targets, [finding]);
  }

  const tasks = bundle.waves.flatMap((wave) => wave.tasks);
  const findings: ReconciliationFinding[] = [];

  if (targets.includes("local")) {
    findings.push({
      status: "in_sync",
      plane: "git_spec",
      plan_id: planId,
      authority: "git_spec",
      needs_triage: false,
      safe_action: "none",
      source: bundle.source_path,
      message: `Loaded ${tasks.length} canonical tasks from ${bundle.source_path}`,
    });
  }

  if (targets.includes("markdown")) {
    findings.push(
      await reconcileMarkdown(bundle, planId, options.readers, repoRoot),
    );
  }

  if (targets.includes("github")) {
    const reader = options.readers?.github;
    if (!reader) {
      findings.push(
        missingReaderFinding(
          "github",
          planId,
          "GitHub snapshot reader requires an injected transport",
        ),
      );
    } else {
      findings.push(...(await reconcileGithub(bundle, planId, reader)));
    }
  }

  if (targets.includes("orm")) {
    const observed = options.readers?.ormSnapshot;
    if (!observed && options.readers?.ormSnapshotFile) {
      try {
        const snapshot = await readOrmPlanSyncSnapshotFile(
          options.readers.ormSnapshotFile,
        );
        findings.push(...reconcileOrmPresent(bundle, planId, snapshot));
      } catch (error) {
        findings.push(
          missingReaderFinding(
            "orm",
            planId,
            `ORM snapshot file could not be read: ${(error as Error).message}`,
          ),
        );
      }
    } else if (!observed) {
      findings.push(
        missingReaderFinding(
          "orm",
          planId,
          "ORM snapshot reader requires an injected snapshot",
        ),
      );
    } else {
      findings.push(...reconcileOrmPresent(bundle, planId, observed));
    }
  }

  if (targets.includes("swarm")) {
    const reader = options.readers?.swarm;
    if (!reader) {
      findings.push(
        missingReaderFinding(
          "swarm",
          planId,
          "Swarm snapshot reader requires an injected store",
        ),
      );
    } else {
      findings.push(reconcileSwarmPresent(bundle, planId, reader));
    }
  }

  if (targets.includes("taskos")) {
    const projected = projectBundleToTaskosV2(bundle, { foldMode: "task" });
    const expected = taskMap(tasks);
    const observed = projectedTaskMap(projected);
    for (const task of tasks) {
      const projection = observed.get(task.urn);
      if (!projection) {
        findings.push({
          status: "missing",
          plane: "taskos_v2",
          plan_id: planId,
          task_urn: task.urn,
          task_code: task.code,
          authority: "git_spec",
          needs_triage: false,
          safe_action: "refresh",
          message: "Canonical task has no TaskOS v2 projection",
        });
      } else {
        findings.push(compareTask(task, projection, planId));
      }
    }
    for (const [urn, projection] of observed) {
      if (!expected.has(urn)) {
        findings.push({
          status: "added",
          plane: "taskos_v2",
          plan_id: planId,
          task_urn: urn,
          task_code: projection.code,
          observed: projection,
          authority: "git_spec",
          needs_triage: true,
          safe_action: "triage",
          message: "TaskOS v2 contains an unknown task projection",
        });
      }
    }
  }

  return makeReport(planId, bundle.source_path, targets, findings);
}

function summaryByStatus(
  findings: readonly ReconciliationFinding[],
): Readonly<Record<ReconciliationStatus, number>> {
  const statuses: ReconciliationStatus[] = [
    "in_sync",
    "missing",
    "added",
    "changed",
    "stale",
    "conflict",
    "unreadable",
    "unauthorized",
  ];
  const counts = Object.fromEntries(
    statuses.map((status) => [status, 0]),
  ) as Record<ReconciliationStatus, number>;
  for (const finding of findings) counts[finding.status] += 1;
  return counts as Readonly<Record<ReconciliationStatus, number>>;
}

function makeReport(
  planId: string,
  sourcePath: string,
  targets: readonly string[],
  findings: readonly ReconciliationFinding[],
): ReconciliationReport {
  const summary = summaryByStatus(findings);
  const clean = findings.every((finding) => finding.status === "in_sync");
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    source_path: sourcePath,
    generated_at: new Date().toISOString(),
    targets,
    findings,
    summary,
    clean,
    noop: clean,
  };
}

export async function readTaskosSnapshot(
  path: string,
): Promise<TaskosV2Projection> {
  return JSON.parse(await readFile(path, "utf8")) as TaskosV2Projection;
}
