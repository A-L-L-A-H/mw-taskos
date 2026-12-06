import { join, relative, resolve, sep as pathSep } from "node:path";
import type {
  LoadedPlanBundle,
  PlanManifest,
  PlanTaskIR,
  WaveDefinition,
  WorkStatus,
} from "../types.js";
import { buildWorkUrn, normalizeOrmTaskCode } from "../urn.js";
import { readJson, readText } from "./fs-utils.js";

interface RawRoadmapTask {
  readonly id: string;
  readonly urn?: string;
  readonly code?: string;
  readonly display_code?: string;
  readonly title: string;
  readonly milestone: string;
  readonly dependsOn?: readonly string[];
  readonly output?: string;
  readonly detailFile?: string;
  readonly labels?: readonly string[];
  readonly priority?: "p0" | "p1" | "p2" | "p3";
  readonly assignee?: string | null;
  readonly status?: string;
  readonly delivery_stage?: "local" | "verified_dev" | "in_main" | "released" | "na";
  readonly model_tier?: "fast" | "standard" | "deep" | "human" | "flash" | "neon" | "argon";
  readonly risk_tier?: "R0" | "R1" | "R2" | "R3" | "R4";
  readonly owner_files?: readonly string[];
  readonly owner_globs?: readonly string[];
  readonly verify_commands?: readonly string[];
  readonly acceptance_criteria?: readonly string[];
  readonly evidence?: string;
}

interface RawRoadmapManifest {
  readonly schemaVersion?: number;
  readonly schema_version?: string;
  readonly plan_id?: string;
  readonly title?: string;
  readonly description?: string;
  readonly repo?: { readonly org?: string; readonly name?: string; readonly target_branch?: string };
  readonly adr_file?: string;
  readonly execution_policy?: PlanManifest["execution_policy"];
  readonly projections?: PlanManifest["projections"];
  readonly milestones?: readonly {
    readonly id: string;
    readonly title?: string;
    readonly file: string;
    readonly spec_file?: string;
    readonly depends_on?: readonly string[];
  }[];
  readonly waves?: readonly {
    readonly id: string;
    readonly title?: string;
    readonly wave_file?: string;
    readonly file?: string;
    readonly spec_file?: string;
    readonly depends_on?: readonly string[];
  }[];
  readonly tasks?: readonly RawRoadmapTask[];
}

function isSafeRepoPath(repoRoot: string, relPath: string): string | null {
  if (!relPath || relPath.includes("\\") || relPath.startsWith("/")) return null;
  const rootAbs = resolve(repoRoot);
  const fullAbs = resolve(rootAbs, relPath);
  const rel = relative(rootAbs, fullAbs);
  if (!rel || rel === ".." || rel.startsWith(`..${pathSep}`)) return null;
  return fullAbs;
}

function parseRoadmapCheckboxes(markdown: string): Map<string, boolean> {
  const checked = new Map<string, boolean>();
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^\s*-\s*\[([ xX])\]\s+(M\d+\.\d+|K\d+-\d+)\b/.exec(line);
    if (match) {
      checked.set(match[2], match[1].toLowerCase() === "x");
    }
  }
  return checked;
}

function normalizeRoadmapStatus(
  rawStatus: string | undefined,
  checkedInRoadmap: boolean | undefined
): WorkStatus {
  if (checkedInRoadmap === true && (!rawStatus || rawStatus === "complete" || rawStatus === "done")) {
    return "done";
  }
  switch ((rawStatus ?? "todo").trim().toLowerCase()) {
    case "backlog":
    case "draft":
    case "planned":
      return "backlog";
    case "todo":
    case "open":
    case "pending":
    case "ready":
      return "todo";
    case "in_progress":
    case "in-progress":
    case "doing":
    case "running":
      return "in_progress";
    case "review":
    case "in_review":
    case "code_review":
      return "review";
    case "blocked":
      return "blocked";
    case "done":
    case "complete":
    case "completed":
    case "closed":
      return "done";
    case "skipped":
      return "skipped";
    case "cancelled":
    case "canceled":
    case "archived":
      return "cancelled";
    default:
      return "todo";
  }
}

function safeOrmCode(rawCode: string): string {
  try {
    return normalizeOrmTaskCode(rawCode);
  } catch {
    return rawCode.replace(/[^A-Za-z0-9_-]/g, "_");
  }
}

function convertRoadmapTask(
  raw: RawRoadmapTask,
  manifest: PlanManifest,
  checkboxes: ReadonlyMap<string, boolean>
): PlanTaskIR {
  const displayCode = raw.display_code ?? raw.id;
  const code = raw.code ?? safeOrmCode(displayCode);
  const milestoneId = raw.milestone;
  const urn =
    raw.urn ??
    buildWorkUrn({
      org: manifest.repo.org,
      repo: manifest.repo.name,
      planId: manifest.plan_id,
      waveId: milestoneId,
      taskId: code,
    });
  const status = normalizeRoadmapStatus(raw.status, checkboxes.get(displayCode));
  const detailFile = raw.detailFile ?? "";

  return {
    urn,
    code,
    display_code: displayCode,
    kind: "task",
    title: raw.title,
    lifecycle: {
      status,
      delivery_stage: raw.delivery_stage ?? (status === "done" ? "verified_dev" : "local"),
      ...(raw.priority ? { priority: raw.priority } : {}),
      ...(raw.model_tier ? { model_tier: raw.model_tier } : {}),
      ...(raw.risk_tier ? { risk_tier: raw.risk_tier } : {}),
      attempts: status === "done" ? 1 : 0,
    },
    governance: {
      owner_files: Array.isArray(raw.owner_files) ? [...raw.owner_files] : [],
      owner_globs: Array.isArray(raw.owner_globs) ? [...raw.owner_globs] : [],
      invariants: [],
      do_not: [],
    },
    graph: {
      depends_on: (raw.dependsOn ?? []).map(safeOrmCode),
    },
    knowledge: {
      spec_files: detailFile ? [detailFile] : [],
      adr_files: manifest.adr_file ? [manifest.adr_file] : [],
      invariant_urns: [],
      doc_urns: [],
    },
    verification: {
      commands: (raw.verify_commands ?? []).map((cmd) => ({ cmd, expected_exit_code: 0 })),
      acceptance_criteria: Array.isArray(raw.acceptance_criteria)
        ? [...raw.acceptance_criteria]
        : raw.output
          ? [raw.output]
          : [],
    },
    projections: {
      taskos_code: displayCode,
      orm_task_code: `${manifest.plan_id}.${code}`,
      external_ref: displayCode,
      ...(raw.evidence ? { evidence_ref: raw.evidence } : {}),
      ...(raw.labels ? { labels: [...raw.labels] } : {}),
      ...(raw.assignee !== undefined ? { assignee: raw.assignee } : {}),
    },
  };
}

/**
 * Auto-detect and load `docs/roadmap/tasks.json` (v2 sharded or v1 flat) as a first-class
 * WorkGraph bundle without duplicating `.plan/` files.
 */
export async function loadRoadmapBundle(repoRoot: string): Promise<LoadedPlanBundle | null> {
  const indexPath = join(repoRoot, "docs", "roadmap", "tasks.json");
  const rawIndex = await readJson<RawRoadmapManifest>(indexPath);
  if (!rawIndex) return null;

  const isModular = Array.isArray(rawIndex.milestones) || Array.isArray(rawIndex.waves);
  const isFlat = Array.isArray(rawIndex.tasks);
  if (!isModular && !isFlat) return null;

  const roadmapMarkdown = await readText(join(repoRoot, "ROADMAP.md"));
  const checkboxes = parseRoadmapCheckboxes(roadmapMarkdown);

  const planId = rawIndex.plan_id ?? "roadmap";
  const org = rawIndex.repo?.org || "moonwitness";
  const repoName = rawIndex.repo?.name || "mw-moonwitness";
  const targetBranch = rawIndex.repo?.target_branch || "dev";

  const shardRefs = (rawIndex.milestones ?? rawIndex.waves ?? []).map((entry) => ({
    id: entry.id,
    title: entry.title ?? entry.id,
    wave_file: ("file" in entry && entry.file) || ("wave_file" in entry && entry.wave_file) || "",
    ...(entry.spec_file ? { spec_file: entry.spec_file } : {}),
    depends_on: [...(entry.depends_on ?? [])],
  }));

  const manifest: PlanManifest = {
    schema_version: "2.0.0",
    plan_id: planId,
    title: rawIndex.title ?? "MoonWitness Master Delivery Roadmap",
    repo: { org, name: repoName, target_branch: targetBranch },
    adr_file: rawIndex.adr_file ?? "docs/decisions/0001-platform-contracts.md",
    execution_policy: rawIndex.execution_policy ?? {
      max_attempts_per_task: 3,
      default_model_tier: "standard",
      escalation_chain: ["fast", "standard", "deep", "human"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: rawIndex.projections ?? {
      github_fold_mode: "task",
      taskos_project: `${repoName}-${planId}`,
      orm_project_code: planId,
    },
    waves: shardRefs,
    documents: [],
  };

  const waves: WaveDefinition[] = [];

  if (isModular) {
    for (const ref of shardRefs) {
      if (!ref.wave_file) continue;
      const absShardPath = isSafeRepoPath(repoRoot, ref.wave_file);
      if (!absShardPath) continue;
      const shard = await readJson<{ milestone?: string; title?: string; tasks?: RawRoadmapTask[] }>(
        absShardPath
      );
      if (!shard || !Array.isArray(shard.tasks)) continue;
      waves.push({
        schema_version: "2.0.0",
        plan_id: planId,
        wave_id: ref.id,
        title: ref.title,
        ...(ref.spec_file ? { spec_file: ref.spec_file } : {}),
        tasks: shard.tasks.map((t) => convertRoadmapTask(t, manifest, checkboxes)),
      });
    }
  } else if (rawIndex.tasks) {
    const grouped = new Map<string, RawRoadmapTask[]>();
    for (const task of rawIndex.tasks) {
      const m = task.milestone || "M0";
      if (!grouped.has(m)) grouped.set(m, []);
      grouped.get(m)!.push(task);
    }
    for (const [milestoneId, rawTasks] of grouped) {
      const ref = {
        id: milestoneId,
        title: milestoneId,
        wave_file: "docs/roadmap/tasks.json",
        depends_on: [],
      };
      (manifest.waves as unknown as typeof shardRefs).push(ref);
      waves.push({
        schema_version: "2.0.0",
        plan_id: planId,
        wave_id: milestoneId,
        title: milestoneId,
        tasks: rawTasks.map((t) => convertRoadmapTask(t, manifest, checkboxes)),
      });
    }
  }

  return {
    format: "roadmap/v2",
    manifest,
    waves,
    documents: [],
    source_path: "docs/roadmap/tasks.json",
  };
}
