/**
 * Native CLI authoring & status commands (`status`, `wave add`, `task add`, `compile-spec`).
 * Eliminates external scripting glue by creating schema-validated `.plan/<id>/` bundles directly.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  LoadedPlanBundle,
  ModelTier,
  PlanManifest,
  PlanTaskIR,
  RiskTier,
  WaveDefinition,
} from "./core/types.js";
import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import { validatePlanBundle } from "./core/validator.js";
import { proveDisjointOwnership } from "./core/disjoint-prover.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "./core/dag.js";
import type { BrainStorageDriver } from "./brain/storage.js";
import { listActiveLeases } from "./runner/lease-manager.js";

export interface AuthoringCliArgs {
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

interface BlueprintTaskInput {
  readonly code: string;
  readonly title: string;
  readonly owner_files: readonly string[];
  readonly owner_globs?: readonly string[];
  readonly depends_on?: readonly string[];
  readonly tier?: ModelTier;
  readonly risk?: RiskTier;
  readonly verify: readonly string[];
  readonly acceptance_criteria: readonly string[];
  readonly do_not?: readonly string[];
  readonly invariants?: readonly { readonly id: string; readonly rule: string }[];
  readonly spec?: string;
}

interface BlueprintWaveInput {
  readonly id: string;
  readonly title: string;
  readonly depends_on?: readonly string[];
  readonly tasks: readonly BlueprintTaskInput[];
}

interface BlueprintSpecInput {
  readonly plan_id?: string;
  readonly title: string;
  readonly org?: string;
  readonly repo_name?: string;
  readonly target_branch?: string;
  readonly default_model_tier?: ModelTier;
  readonly model_routing?: Partial<Record<Exclude<ModelTier, "human">, string>>;
  readonly adr_summary?: string;
  readonly waves: readonly BlueprintWaveInput[];
}

function splitList(raw: string | boolean | undefined, sep = ","): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw.split(sep).map((s) => s.trim()).filter(Boolean);
}

function parseInvariants(raw: string | boolean | undefined): Array<{ id: string; rule: string }> {
  return splitList(raw, ";").map((entry, idx) => {
    const eq = entry.indexOf("=");
    if (eq > 0) {
      const id = entry.slice(0, eq).trim();
      const rule = entry.slice(eq + 1).trim();
      return { id: id.startsWith("INV-") ? id : `INV-${id}`, rule: rule || id };
    }
    return { id: `INV-${idx + 1}`, rule: entry };
  });
}

function buildTaskRecord(
  org: string,
  repoName: string,
  planId: string,
  waveId: string,
  input: BlueprintTaskInput
): PlanTaskIR {
  const ownerFiles = input.owner_files.slice(0, 3);
  const overflowGlobs = input.owner_files.slice(3);
  const ownerGlobs = [...new Set([...(input.owner_globs ?? []), ...overflowGlobs])];
  return {
    urn: `urn:mw:work:${org}/${repoName}:${planId}:${waveId}/${input.code}`,
    code: input.code,
    kind: "task",
    title: input.title,
    lifecycle: {
      status: "todo",
      delivery_stage: "local",
      model_tier: input.tier ?? "fast",
      risk_tier: input.risk ?? "R1",
      attempts: 0,
    },
    governance: {
      owner_files: ownerFiles,
      owner_globs: ownerGlobs,
      invariants: [...(input.invariants ?? [])],
      do_not: input.do_not ? [...input.do_not] : ["Never modify files outside owner_files/owner_globs"],
    },
    graph: { depends_on: [...(input.depends_on ?? [])] },
    knowledge: {
      spec_files: [`.plan/${planId}/specs/${waveId}.md`],
      adr_files: [`.plan/${planId}/ADR-001-${planId}.md`],
      invariant_urns: [],
      doc_urns: [],
    },
    verification: {
      commands: input.verify.map((cmd) => ({ cmd, expected_exit_code: 0 })),
      acceptance_criteria: [...input.acceptance_criteria],
    },
    projections: { taskos_code: input.code },
  };
}

function renderTaskSpecSection(task: PlanTaskIR, extraSpec?: string): string {
  const lines = [
    `## ${task.code} - ${task.title}`,
    `- **Tier:** \`${task.lifecycle.model_tier ?? "fast"}\` | **Risk:** \`${task.lifecycle.risk_tier ?? "R1"}\``,
    `- **Owner Files:** ${task.governance.owner_files.map((f) => `\`${f}\``).join(", ")}`,
  ];
  if (task.governance.owner_globs && task.governance.owner_globs.length > 0) {
    lines.push(`- **Owner Globs:** ${task.governance.owner_globs.map((g) => `\`${g}\``).join(", ")}`);
  }
  if (extraSpec) lines.push("", extraSpec.trim());
  lines.push(`- **Verify:** \`${task.verification.commands.map((c) => c.cmd).join(" && ")}\``, "");
  return lines.join("\n");
}

async function runStrictBundleCheck(repoRoot: string, planId: string) {
  const loaded = await loadPlanBundle(repoRoot, planId);
  if (!loaded) throw new Error(`Failed to reload generated plan: ${planId}`);
  const validation = await validatePlanBundle(loaded, { repoRoot });
  const all = loaded.waves.flatMap((w) => w.tasks);
  const proof = proveDisjointOwnership(all);
  const dag = buildWorkGraphDag(all);
  const ok = validation.errors.length === 0 && proof.conflicts.length === 0 && dag.cycles.length === 0;
  return { ok, errors: validation.errors, conflicts: proof.conflicts, cycles: dag.cycles, bundle: loaded };
}

function summarizeBundleStatus(bundle: LoadedPlanBundle, activeLeases: readonly { taskUrn: string }[]) {
  const allTasks = bundle.waves.flatMap((w) => w.tasks);
  const dag = buildWorkGraphDag(allTasks);
  const frontier = selectDisjointFrontier(dag, 8).map((n) => n.code);
  const isDone = (status: string) => status === "done" || status === "skipped";
  const done = allTasks.filter((t) => isDone(t.lifecycle.status)).length;
  const blocked = allTasks.filter((t) => t.lifecycle.status === "blocked").length;
  const inProgress = allTasks.filter((t) => t.lifecycle.status === "in_progress").length;
  const leases = activeLeases.filter((l) => l.taskUrn.includes(`:${bundle.manifest.plan_id}:`));
  return {
    plan_id: bundle.manifest.plan_id,
    total: allTasks.length,
    done,
    in_progress: inProgress,
    blocked,
    pct: allTasks.length === 0 ? 0 : Math.round((done / allTasks.length) * 100),
    frontier,
    active_leases: leases.length,
    waves: bundle.waves.map((w) => ({
      wave_id: w.wave_id,
      done: w.tasks.filter((t) => isDone(t.lifecycle.status)).length,
      total: w.tasks.length,
    })),
  };
}

export async function cmdStatus(
  repoRoot: string,
  planIdArg: string | undefined,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const found = planIdArg ? await loadPlanBundle(repoRoot, planIdArg) : null;
  const bundles = planIdArg ? (found ? [found] : []) : await discoverPlans(repoRoot);
  if (bundles.length === 0) throw new Error(`plan not found: ${planIdArg ?? "(none)"}`);
  const activeLeases = await listActiveLeases(store);
  const summaries = bundles.map((b) => summarizeBundleStatus(b, activeLeases));
  if (json) {
    process.stdout.write(`${JSON.stringify(summaries.length === 1 ? summaries[0] : summaries, null, 2)}\n`);
    return;
  }
  const lines = summaries.map((s) => {
    const f = s.frontier.join(", ");
    return `${s.plan_id}: ${s.done}/${s.total} (${s.pct}%) active=${s.in_progress} blocked=${s.blocked} | [${f}]`;
  });
  process.stdout.write(`${lines.join("\n")}\n`);
}

export async function cmdWaveAdd(repoRoot: string, args: AuthoringCliArgs, json: boolean): Promise<void> {
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const waveId = args.flags.id as string | undefined;
  const title = (args.flags.title as string | undefined) ?? (waveId ? `Wave ${waveId}` : undefined);
  if (!planId || !waveId || !title) {
    throw new Error("wave add requires <plan-id> --id <wave-id> [--title <title>]");
  }
  const planDir = join(repoRoot, ".plan", planId);
  const manifestPath = join(planDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as PlanManifest;
  if (manifest.waves.some((w) => w.id === waveId)) throw new Error(`wave already exists: ${waveId}`);

  const waveRel = `.plan/${planId}/waves/${waveId}.json`;
  const specRel = `.plan/${planId}/specs/${waveId}.md`;
  const dependsOn = splitList(args.flags["depends-on"]);
  const nextWaves = [
    ...manifest.waves,
    { id: waveId, title, wave_file: waveRel, spec_file: specRel, depends_on: dependsOn },
  ];
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, waves: nextWaves }, null, 2)}\n`, "utf8");
  const waveObj: WaveDefinition = { schema_version: "1.0.0", plan_id: planId, wave_id: waveId, title, tasks: [] };
  await writeFile(join(planDir, "waves", `${waveId}.json`), `${JSON.stringify(waveObj, null, 2)}\n`, "utf8");
  await writeFile(join(planDir, "specs", `${waveId}.md`), `# ${title}\n\n`, "utf8");
  const payload = { ok: true, plan_id: planId, wave_id: waveId, wave_file: waveRel, spec_file: specRel };
  process.stdout.write(`${json ? JSON.stringify(payload, null, 2) : `added wave ${waveId} to ${planId}`}\n`);
}

function buildTaskFromCliFlags(
  manifest: PlanManifest,
  planId: string,
  waveId: string,
  args: AuthoringCliArgs
): PlanTaskIR {
  const code = args.flags.code as string;
  const title = args.flags.title as string;
  const ac = splitList(args.flags.ac, ";");
  const doNot = splitList(args.flags["do-not"], ";");
  return buildTaskRecord(manifest.repo.org, manifest.repo.name, planId, waveId, {
    code,
    title,
    owner_files: splitList(args.flags.owner),
    owner_globs: splitList(args.flags.globs),
    depends_on: splitList(args.flags["depends-on"]),
    tier: (args.flags.tier as ModelTier | undefined) ?? manifest.execution_policy.default_model_tier,
    risk: (args.flags.risk as RiskTier | undefined) ?? "R1",
    verify: splitList(args.flags.verify, ";"),
    acceptance_criteria: ac.length > 0 ? ac : [`${code} verification command exits 0`],
    do_not: doNot.length > 0 ? doNot : undefined,
    invariants: parseInvariants(args.flags.inv),
  });
}

function requireTaskAddArgs(args: AuthoringCliArgs): {
  planId: string;
  waveId: string;
  code: string;
  title: string;
} {
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const waveId = args.flags.wave as string | undefined;
  const code = args.flags.code as string | undefined;
  const title = args.flags.title as string | undefined;
  if (!planId || !waveId || !code || !title || !args.flags.owner || !args.flags.verify) {
    throw new Error("task add requires <plan-id> --wave <W> --code <C> --title <t> --owner <f> --verify <cmd>");
  }
  return { planId, waveId, code, title };
}

export async function cmdTaskAdd(repoRoot: string, args: AuthoringCliArgs, json: boolean): Promise<void> {
  const { planId, waveId, code, title } = requireTaskAddArgs(args);
  const planDir = join(repoRoot, ".plan", planId);
  const manifest = JSON.parse(await readFile(join(planDir, "manifest.json"), "utf8")) as PlanManifest;
  const wavePath = join(planDir, "waves", `${waveId}.json`);
  const wave = JSON.parse(await readFile(wavePath, "utf8")) as WaveDefinition;
  if (wave.tasks.some((t) => t.code === code)) throw new Error(`task already exists in ${waveId}: ${code}`);
  const newTask = buildTaskFromCliFlags(manifest, planId, waveId, args);
  await writeFile(wavePath, `${JSON.stringify({ ...wave, tasks: [...wave.tasks, newTask] }, null, 2)}\n`, "utf8");
  const specPath = join(planDir, "specs", `${waveId}.md`);
  const existingSpec = existsSync(specPath) ? await readFile(specPath, "utf8") : `# ${wave.title}\n\n`;
  await writeFile(specPath, `${existingSpec.trimEnd()}\n\n${renderTaskSpecSection(newTask)}`, "utf8");
  const check = await runStrictBundleCheck(repoRoot, planId);
  if (!check.ok) process.exitCode = 1;
  const res = {
    ok: check.ok,
    plan_id: planId,
    wave_id: waveId,
    code,
    errors: check.errors,
    conflicts: check.conflicts,
    cycles: check.cycles,
  };
  process.stdout.write(`${json ? JSON.stringify(res, null, 2) : `${check.ok ? "ADDED" : "INVALID"} ${code}`}\n`);
}

type BlueprintRouting = Partial<Record<Exclude<ModelTier, "human">, string>>;

function routingFromBlueprint(bp: BlueprintSpecInput): { model_routing?: BlueprintRouting } {
  return bp.model_routing ? { model_routing: bp.model_routing } : {};
}

function buildManifestFromBlueprint(planId: string, bp: BlueprintSpecInput): PlanManifest {
  const routing = routingFromBlueprint(bp);
  const org = bp.org ?? "local";
  const name = bp.repo_name ?? "repo";
  const targetBranch = bp.target_branch ?? "main";
  const tier = bp.default_model_tier ?? "fast";
  const repo = { org, name, target_branch: targetBranch };
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    title: bp.title,
    repo,
    adr_file: `.plan/${planId}/ADR-001-${planId}.md`,
    execution_policy: {
      max_attempts_per_task: 2,
      default_model_tier: tier,
      escalation_chain: ["fast", "standard", "deep", "human"],
      require_clean_scope: true,
      auto_commit: false,
      ...routing,
    },
    projections: { github_fold_mode: "wave", taskos_project: planId, orm_project_code: planId },
    waves: bp.waves.map((w) => ({
      id: w.id,
      title: w.title,
      wave_file: `.plan/${planId}/waves/${w.id}.json`,
      spec_file: `.plan/${planId}/specs/${w.id}.md`,
      depends_on: [...(w.depends_on ?? [])],
    })),
    documents: [],
  };
}

async function writeBlueprintWaves(
  planDir: string,
  planId: string,
  manifest: PlanManifest,
  waves: readonly BlueprintWaveInput[]
): Promise<number> {
  let totalTasks = 0;
  for (const w of waves) {
    const tasks = w.tasks.map((t) => buildTaskRecord(manifest.repo.org, manifest.repo.name, planId, w.id, t));
    totalTasks += tasks.length;
    const waveDef: WaveDefinition = { schema_version: "1.0.0", plan_id: planId, wave_id: w.id, title: w.title, tasks };
    await writeFile(join(planDir, "waves", `${w.id}.json`), `${JSON.stringify(waveDef, null, 2)}\n`, "utf8");
    const specLines = [`# ${w.title}`, "", ...w.tasks.map((t, i) => renderTaskSpecSection(tasks[i]!, t.spec))];
    await writeFile(join(planDir, "specs", `${w.id}.md`), `${specLines.join("\n")}\n`, "utf8");
  }
  return totalTasks;
}

export async function cmdCompileSpec(repoRoot: string, args: AuthoringCliArgs, json: boolean): Promise<void> {
  const fromPath = args.flags.from as string | undefined;
  if (!fromPath) throw new Error("compile-spec requires --from <blueprint.json>");
  const blueprint = JSON.parse(await readFile(resolve(repoRoot, fromPath), "utf8")) as BlueprintSpecInput;
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined) ?? blueprint.plan_id;
  if (!planId) throw new Error("compile-spec requires <plan-id> or blueprint.plan_id");
  const planDir = join(repoRoot, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  const manifest = buildManifestFromBlueprint(planId, blueprint);
  await writeFile(join(planDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const summary = blueprint.adr_summary ?? "Compiled natively by plan-taskos compile-spec.";
  await writeFile(
    join(planDir, `ADR-001-${planId}.md`),
    `# ADR-001 - ${blueprint.title}\n\n- **Plan ID:** \`${planId}\`\n\n## Summary\n\n${summary}\n`,
    "utf8"
  );
  const totalTasks = await writeBlueprintWaves(planDir, planId, manifest, blueprint.waves);
  const check = await runStrictBundleCheck(repoRoot, planId);
  if (!check.ok) process.exitCode = 1;
  const res = {
    ok: check.ok,
    plan_id: planId,
    waves: blueprint.waves.length,
    tasks: totalTasks,
    errors: check.errors,
    conflicts: check.conflicts,
    cycles: check.cycles,
  };
  const label = check.ok ? "COMPILED" : "FAILED";
  const text = `${label} ${planId} (${totalTasks} tasks / ${blueprint.waves.length} waves)`;
  process.stdout.write(`${json ? JSON.stringify(res, null, 2) : text}\n`);
}
