import { join } from "node:path";
import type { LoadedPlanBundle, PlanManifest, WaveDefinition, PlanTaskIR, RepoIdentity } from "../types.js";
import { parseLegacyPlan, type ParsedLegacyTask, type LegacyPlanData } from "./legacy-parser.js";
import { readText } from "./fs-utils.js";
import { redactSensitiveText } from "../redaction.js";
import { normalizeRepoPath } from "../paths.js";

function createPlanManifest(legacy: LegacyPlanData): PlanManifest {
  const repo: RepoIdentity = { org: "", name: "", target_branch: "main" };
  return {
    schema_version: "1.0.0",
    plan_id: legacy.planId,
    title: legacy.title,
    repo,
    adr_file: "",
    execution_policy: {
      max_attempts_per_task: 3,
      default_model_tier: "flash",
      escalation_chain: ["flash", "neon", "argon", "human"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: {
      github_fold_mode: "task",
      taskos_project: "default",
      orm_project_code: "default",
    },
    waves: legacy.waveFiles,
    documents: [],
  };
}

async function findWaveCode(
  legacy: LegacyPlanData,
  code: string,
  repoRoot: string
): Promise<string | undefined> {
  for (const wf of legacy.waveFiles) {
    if (!wf.wave_file) continue;
    try {
      const playbookContent = await readText(join(repoRoot, wf.wave_file));
      if (playbookContent.includes(code)) return wf.id;
    } catch {
      // ignore unreadable playbook
    }
  }
  return undefined;
}

function guessWaveCode(code: string): string {
  const prefixMatch = /^([A-Za-z])/.exec(code);
  return prefixMatch ? `W${prefixMatch[1]}` : "W0";
}

function buildTaskGovernance(task: ParsedLegacyTask) {
  return {
    owner_files: task.ownerFiles.map((f) => {
      try {
        return normalizeRepoPath(f);
      } catch {
        return f;
      }
    }),
    owner_globs: task.ownerFiles.filter((f) => f.includes("*") || f.includes("**")).map(normalizeRepoPath),
    invariants: [],
    do_not: [],
  };
}

function buildTaskLifecycle(task: ParsedLegacyTask) {
  return {
    status: task.status as "backlog" | "done",
    delivery_stage: "local" as const,
    attempts: 0,
  };
}

function buildTaskGraph(task: ParsedLegacyTask) {
  return { depends_on: task.dependsOn };
}

function buildTaskKnowledge(): PlanTaskIR["knowledge"] {
  return {
    spec_files: [],
    adr_files: [],
    invariant_urns: [],
    doc_urns: [],
  };
}

function buildTaskVerification(task: ParsedLegacyTask) {
  return {
    commands: task.verifyCommands,
    acceptance_criteria: task.acceptanceCriteria,
  };
}

function buildTaskProjections(task: ParsedLegacyTask) {
  return { taskos_code: task.code };
}

function buildPlanTask(
  task: ParsedLegacyTask,
  legacy: LegacyPlanData,
  waveCode: string
): PlanTaskIR {
  const repo = legacy.repo;
  return {
    urn: `urn:mw:work:${repo.org}/${repo.name}:${legacy.planId}:${waveCode}/${task.code}`,
    code: task.code,
    kind: "task",
    title: task.title,
    lifecycle: buildTaskLifecycle(task),
    governance: buildTaskGovernance(task),
    graph: buildTaskGraph(task),
    knowledge: buildTaskKnowledge(),
    verification: buildTaskVerification(task),
    projections: buildTaskProjections(task),
  };
}

export async function loadLegacyPlan(
  repoRoot: string,
  planId: string
): Promise<LoadedPlanBundle | null> {
  const planFilePath = join(repoRoot, ".plan", `${planId}.md`);
  const content = await readText(planFilePath);
  if (!content) return null;

  const legacy = await parseLegacyPlan(content, planFilePath);
  const manifest = createPlanManifest(legacy);

  const tasksByWave = new Map<string, PlanTaskIR[]>();

  for (const [code, task] of legacy.tasks) {
    let waveCode = await findWaveCode(legacy, code, repoRoot);
    if (!waveCode) waveCode = guessWaveCode(code);
    if (!tasksByWave.has(waveCode)) tasksByWave.set(waveCode, []);

    const planTask = buildPlanTask(task, legacy, waveCode);
    tasksByWave.get(waveCode)!.push(planTask);
  }

  const waves: WaveDefinition[] = [];
  for (const [waveCode, waveTasks] of tasksByWave) {
    const waveFile = legacy.waveFiles.find((w) => w.id === waveCode) || {
      id: waveCode,
      title: waveCode,
      wave_file: `.plan/wave-${waveCode.toLowerCase()}.md`,
      depends_on: [],
    };
    waves.push({
      schema_version: "1.0.0",
      plan_id: legacy.planId,
      wave_id: waveCode,
      title: waveFile.title,
      tasks: waveTasks,
    });
  }

  return {
    format: "legacy-markdown",
    manifest,
    waves,
    documents: [],
    source_path: `.plan/${planId}.md`,
  };
}