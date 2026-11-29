import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadPlanBundle } from "../core/loader.js";
import { projectBundleToTaskosV2, type TaskosV2Projection, type TaskosV2Task } from "../adapters/taskos-v2.adapter.js";
import { planMarkdownAdapter } from "../adapters/plan-md.adapter.js";
import { planGitHubOperations, type GitHubIssue, type GitHubTransport } from "../adapters/github.adapter.js";
import { buildPlanSyncPayload, type OrmPlanSyncPayload } from "../adapters/orm-http.adapter.js";
import { exportSwarmWaveManifest, type SwarmWaveManifest } from "../adapters/swarm.adapter.js";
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
  readonly plane: "git_spec" | "taskos_v2" | "markdown" | "github" | "orm" | "swarm";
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

function projectedTaskMap(projection: TaskosV2Projection): Map<string, TaskosV2Task> {
  return new Map(projection.tasks.map((task) => [task.metadata.plan_urn, task]));
}

function compareTask(expected: PlanTaskIR, observed: TaskosV2Task, planId: string): ReconciliationFinding {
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
    message: same ? "TaskOS v2 projection matches canonical task" : "TaskOS v2 projection differs from canonical task",
  };
}

export interface ReconciliationReaders {
  readonly markdownPlanRoot?: string;
  readonly github?: { readonly transport: GitHubTransport; readonly repoId: string; readonly issues?: readonly GitHubIssue[] };
  readonly ormSnapshot?: OrmPlanSyncPayload;
  readonly swarm?: { readonly store: BrainStorageDriver; readonly waveId?: string; readonly maxParallel?: number };
}

export async function reconcilePlan(
  repoRoot: string,
  planId: string,
  options: { readonly targets?: readonly string[]; readonly readers?: ReconciliationReaders } = {},
): Promise<ReconciliationReport> {
  const targets = options.targets?.length ? options.targets : ["local", "taskos"];
  let bundle: LoadedPlanBundle;
  try {
    const loaded = await loadPlanBundle(repoRoot, planId);
    if (!loaded) throw new Error(`plan not found: ${planId}`);
    bundle = loaded;
  } catch (error) {
    const finding: ReconciliationFinding = {
      status: "unreadable", plane: "git_spec", plan_id: planId,
      authority: "git_spec", needs_triage: true, safe_action: "triage",
      message: (error as Error).message,
    };
    return makeReport(planId, repoRoot, targets, [finding]);
  }

  const tasks = bundle.waves.flatMap((wave) => wave.tasks);
  const findings: ReconciliationFinding[] = [];
  if (targets.includes("local")) {
    findings.push({
      status: "in_sync", plane: "git_spec", plan_id: planId, authority: "git_spec",
      needs_triage: false, safe_action: "none", source: bundle.source_path,
      message: `Loaded ${tasks.length} canonical tasks from ${bundle.source_path}`,
    });
  }
  if (targets.includes("markdown")) {
    const diff = await planMarkdownAdapter.planSync(bundle, { planRoot: options.readers?.markdownPlanRoot ?? repoRoot, checkOnly: true });
    findings.push({ status: diff.changed.length ? "changed" : "in_sync", plane: "markdown", plan_id: planId,
      authority: "git_spec", needs_triage: false, safe_action: diff.changed.length ? "refresh" : "none", source: String(diff.changed[0] ?? bundle.source_path),
      expected_hash: diff.content_hash, message: diff.changed.length ? "Markdown projection differs from canonical plan" : "Markdown projection matches canonical plan" });
  }
  if (targets.includes("github")) {
    const reader = options.readers?.github;
    if (!reader) findings.push({ status: "unreadable", plane: "github", plan_id: planId, authority: "git_spec", needs_triage: true, safe_action: "triage", message: "GitHub snapshot reader requires an injected transport" });
    else {
      const issues = reader.issues ?? await reader.transport.listIssues({ labels: ["plan-taskos"] });
      const ops = planGitHubOperations({ bundle, context: { repoId: reader.repoId, foldMode: "task" }, remoteIssues: issues });
      for (const op of ops) findings.push({ status: op.operation === "noop" ? "in_sync" : op.operation === "conflict" || op.operation === "needs-triage" ? "conflict" : "changed", plane: "github", plan_id: planId, task_code: op.key, authority: "git_spec", needs_triage: op.operation === "conflict" || op.operation === "needs-triage", safe_action: op.operation === "noop" ? "none" : "refresh", message: `GitHub operation: ${op.operation}` });
    }
  }
  if (targets.includes("orm")) {
    const observed = options.readers?.ormSnapshot;
    if (!observed) findings.push({ status: "unreadable", plane: "orm", plan_id: planId, authority: "git_spec", needs_triage: true, safe_action: "triage", message: "ORM snapshot reader requires an injected snapshot" });
    else { const expected = buildPlanSyncPayload(bundle); const same = hash(expected) === hash(observed); findings.push({ status: same ? "in_sync" : "changed", plane: "orm", plan_id: planId, authority: "git_spec", needs_triage: false, safe_action: same ? "none" : "refresh", expected_hash: hash(expected), observed_hash: hash(observed), message: same ? "ORM snapshot matches canonical plan" : "ORM snapshot differs from canonical plan" }); }
  }
  if (targets.includes("swarm")) {
    const reader = options.readers?.swarm;
    if (!reader) findings.push({ status: "unreadable", plane: "swarm", plan_id: planId, authority: "git_spec", needs_triage: true, safe_action: "triage", message: "Swarm snapshot reader requires an injected store" });
    else { const snapshot: SwarmWaveManifest = exportSwarmWaveManifest(reader.store, bundle, reader); findings.push({ status: "in_sync", plane: "swarm", plan_id: planId, authority: "git_spec", needs_triage: false, safe_action: "none", observed: snapshot, observed_hash: hash(snapshot), message: "Swarm frontier snapshot loaded" }); }
  }
  if (targets.includes("taskos")) {
    const projected = projectBundleToTaskosV2(bundle, { foldMode: "task" });
    const expected = taskMap(tasks);
    const observed = projectedTaskMap(projected);
    for (const task of tasks) {
      const projection = observed.get(task.urn);
      if (!projection) {
        findings.push({ status: "missing", plane: "taskos_v2", plan_id: planId, task_urn: task.urn, task_code: task.code,
          authority: "git_spec", needs_triage: false, safe_action: "refresh", message: "Canonical task has no TaskOS v2 projection" });
      } else findings.push(compareTask(task, projection, planId));
    }
    for (const [urn, projection] of observed) {
      if (!expected.has(urn)) findings.push({ status: "added", plane: "taskos_v2", plan_id: planId, task_urn: urn, task_code: projection.code,
        observed: projection, authority: "git_spec", needs_triage: true, safe_action: "triage", message: "TaskOS v2 contains an unknown task projection" });
    }
  }
  return makeReport(planId, bundle.source_path, targets, findings);
}

function makeReport(planId: string, sourcePath: string, targets: readonly string[], findings: readonly ReconciliationFinding[]): ReconciliationReport {
  const summary = Object.fromEntries(["in_sync", "missing", "added", "changed", "stale", "conflict", "unreadable", "unauthorized"].map((status) => [status, findings.filter((finding) => finding.status === status).length])) as Record<ReconciliationStatus, number>;
  const clean = findings.every((finding) => finding.status === "in_sync");
  return { schema_version: "1.0.0", plan_id: planId, source_path: sourcePath, generated_at: new Date().toISOString(), targets, findings, summary, clean, noop: clean };
}

export async function readTaskosSnapshot(path: string): Promise<TaskosV2Projection> {
  return JSON.parse(await readFile(path, "utf8")) as TaskosV2Projection;
}
