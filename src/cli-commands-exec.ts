/**
 * CLI Execution Commands
 *
 * Contains: init, lint, reindex, dag, next, recall, impact, claim, verify,
 * complete, fail, block, sleep, and helper functions.
 * Extracted from cli.ts for maintainability.
 */

import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import { matchesTaskIdentifier } from "./core/urn.js";
import { validatePlanBundle } from "./core/validator.js";
import { proveDisjointOwnership } from "./core/disjoint-prover.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "./core/dag.js";
import { openBrainStore } from "./brain/storage.js";
import { initializeBrainSchema } from "./brain/schema.js";
import { reindexBrainFromRepo } from "./brain/reindex.js";
import { hybridRecall } from "./brain/hybrid-recall.js";
import { queryBlastRadiusImpact } from "./brain/knowledge-graph.js";
import { runNonRemSleepConsolidation } from "./brain/episodic-memory.js";
import { compileCognitiveMicroBrief } from "./runner/brief-compiler.js";
import { claimTaskLease, getActiveLease, releaseTaskLease } from "./runner/lease-manager.js";
import { captureBaselineDirtyFiles, executeVerifyCommands } from "./runner/scope-gate.js";
import { blockTask, completeMicroTask, recordMicroTaskFailure } from "./runner/proof-runner.js";
import type { LoadedPlanBundle, PlanTaskIR } from "./core/types.js";
import type { ParsedArgs } from "./cli.js";
import { formatLintText } from "./cli-help.js";
import { registerWorkspacePath } from "./server/workspace-registry.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function out(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

function fail(message: string): never {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

async function firstBundle(repoRoot: string, planId?: string): Promise<LoadedPlanBundle> {
  const bundle = planId
    ? await loadPlanBundle(repoRoot, planId)
    : (await discoverPlans(repoRoot))[0] ?? null;
  if (!bundle) fail(`plan not found: ${planId ?? "(no plans discovered under .plan/)"}`);
  return bundle;
}

function allTasks(bundle: LoadedPlanBundle): PlanTaskIR[] {
  return bundle.waves.flatMap((w) => w.tasks);
}

async function openStoreFor(repoRoot: string) {
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  const store = await openBrainStore({ dbPath });
  initializeBrainSchema(store);
  return store;
}

async function findTask(repoRoot: string, planId: string | undefined, taskId: string) {
  const bundle = await firstBundle(repoRoot, planId);
  const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, taskId));
  if (!task) fail(`task not found: ${taskId}`);
  return { bundle, task };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function buildInitManifest(planId: string, title: string) {
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    title,
    repo: { org: "local", name: "repo", target_branch: "main" },
    adr_file: `.plan/${planId}/ADR-001-${planId}.md`,
    execution_policy: {
      max_attempts_per_task: 3,
      default_model_tier: "fast",
      escalation_chain: ["fast", "standard", "deep", "human"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: { github_fold_mode: "wave", taskos_project: planId, orm_project_code: planId },
    waves: [
      { id: "W0", title: "Wave 0", wave_file: `.plan/${planId}/waves/W0.json`, depends_on: [] },
    ],
    documents: [],
  };
}

async function writeInitFiles(
  repoRoot: string,
  planDir: string,
  planId: string,
  title: string
): Promise<void> {
  const wave = { schema_version: "1.0.0", plan_id: planId, wave_id: "W0", title: "Wave 0", tasks: [] };
  const adr =
    `# ADR-001 — ${title}\n\n## Status\n\naccepted\n\n## Context\n\nWhy this plan exists.\n` +
    `\n## Decision\n\nWhat was decided.\n`;
  const master = [
    `# ${title}`, "", `- **Plan ID:** \`${planId}\``, `- **Total Micro-Tasks:** \`0\``,
    `- **Target Branch:** \`main\``, "", "## Global Micro-Task Checklist", "",
    "### Wave W0 — Wave 0", "", "## Execution Progress Ledger", "", "",
  ].join("\n");

  await writeFile(join(planDir, "manifest.json"), JSON.stringify(buildInitManifest(planId, title), null, 2), "utf8");
  await writeFile(join(planDir, "waves", "W0.json"), JSON.stringify(wave, null, 2), "utf8");
  const w0Spec = `# Wave 0 Spec — ${title}\n\nDescribe the wave spec here.\n`;
  await writeFile(join(planDir, "specs", "W0.md"), w0Spec, "utf8");
  await writeFile(join(planDir, `ADR-001-${planId}.md`), adr, "utf8");
  await writeFile(join(repoRoot, ".plan", `${planId}.md`), master, "utf8");
}

export async function scaffoldPlanBundle(
  repoRoot: string,
  planId: string,
  title: string,
): Promise<{ planDir: string; scaffolded: string[] }> {
  const planDir = join(repoRoot, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await mkdir(join(repoRoot, ".plan"), { recursive: true });
  await writeInitFiles(repoRoot, planDir, planId, title);
  return { planDir, scaffolded: [`.plan/${planId}`] };
}

export async function cmdInit(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = args.positional[0];
  if (!planId) fail("init requires <plan-id>");
  const title = (args.flags.title as string | undefined) ?? planId;

  const { scaffolded } = await scaffoldPlanBundle(repoRoot, planId, title);
  out({ ok: true, plan_id: planId, scaffolded }, json);
}

async function fixV1Bundle(repoRoot: string, bundle: LoadedPlanBundle): Promise<number> {
  if (bundle.format !== "plan-taskos/v1") return 0;
  let repaired = 0;
  const planId = bundle.manifest.plan_id;
  for (const waveRef of bundle.manifest.waves) {
    const wave = bundle.waves.find((w) => w.wave_id === waveRef.id);
    if (!wave) continue;
    const wavePath = waveRef.wave_file.endsWith(".json")
      ? join(repoRoot, waveRef.wave_file)
      : join(repoRoot, ".plan", planId, "waves", `${wave.wave_id}.json`);
    let waveChanged = false;
    const updatedTasks = wave.tasks.map((task) => {
      const ownerFiles = [...(task.governance.owner_files ?? [])];
      const ownerGlobs = [...(task.governance.owner_globs ?? [])];
      if (ownerFiles.length > 3) {
        ownerGlobs.push(...ownerFiles.splice(3));
        waveChanged = true;
        repaired += 1;
      }
      return {
        ...task,
        governance: {
          ...task.governance,
          owner_files: ownerFiles,
          owner_globs: [...new Set(ownerGlobs)],
        },
        projections: {
          ...task.projections,
          taskos_code: task.projections.taskos_code ?? task.code,
        },
      };
    });
    if (waveChanged) {
      await writeFile(wavePath, `${JSON.stringify({ ...wave, tasks: updatedTasks }, null, 2)}\n`, "utf8");
    }
    const specRel = waveRef.spec_file ?? `.plan/${planId}/specs/${wave.wave_id}.md`;
    const specPath = join(repoRoot, specRel);
    try {
      let specText = await readFile(specPath, "utf8");
      let specChanged = false;
      for (const task of updatedTasks) {
        const headingRe = new RegExp(`^##\\s+${task.code}\\b`, "m");
        if (!headingRe.test(specText)) {
          specText += `\n## ${task.code} - ${task.title}\n\n- **Verify:** \`${task.verification.commands.map((c) => c.cmd).join(" && ")}\`\n`;
          specChanged = true;
          repaired += 1;
        }
      }
      if (specChanged) await writeFile(specPath, specText, "utf8");
    } catch {
      // ignore missing spec path
    }
  }
  return repaired;
}

export async function cmdLint(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const fix = args.flags.fix === true;
  let bundles = planId ? [await loadPlanBundle(repoRoot, planId)] : await discoverPlans(repoRoot);
  if (fix) {
    let totalFixed = 0;
    for (const bundle of bundles) {
      if (bundle) totalFixed += await fixV1Bundle(repoRoot, bundle);
    }
    if (totalFixed > 0) {
      bundles = planId ? [await loadPlanBundle(repoRoot, planId)] : await discoverPlans(repoRoot);
    }
  }
  const results: unknown[] = [];
  let ok = true;

  for (const bundle of bundles) {
    if (!bundle) continue;
    const validation = await validatePlanBundle(bundle, { repoRoot });
    const proof = proveDisjointOwnership(allTasks(bundle));
    const dag = buildWorkGraphDag(allTasks(bundle));
    const entryOk =
      validation.errors.length === 0 && proof.conflicts.length === 0 && dag.cycles.length === 0;
    if (!entryOk) ok = false;
    results.push({
      plan_id: bundle.manifest.plan_id,
      ok: entryOk,
      validation_errors: validation.errors.length,
      validation_warnings: validation.warnings.length,
      ownership_conflicts: proof.conflicts.length,
      cycles: dag.cycles.length,
    });
  }

  out(json ? { ok, plans: results } : formatLintText(results), json);
  if (!ok) process.exitCode = 1;
}

export async function cmdReindex(repoRoot: string, json: boolean): Promise<void> {
  const store = await openStoreFor(repoRoot);
  try {
    const result = await reindexBrainFromRepo(store, repoRoot);
    try {
      registerWorkspacePath(repoRoot);
    } catch {
      // Best-effort workspace registration must never fail reindex.
    }
    out(
      json ? result : `reindexed ${result.nodeCount} nodes / ${result.edgeCount} edges in ${result.durationMs}ms`,
      json
    );
  } finally {
    store.close();
  }
}

export async function cmdDag(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const bundle = await firstBundle(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined));
  const dag = buildWorkGraphDag(allTasks(bundle));
  const frontier = selectDisjointFrontier(dag, 4);
  const summary = {
    plan_id: bundle.manifest.plan_id,
    waves: bundle.waves.map((w) => ({
      wave_id: w.wave_id,
      tasks: w.tasks.length,
      done: w.tasks.filter(
        (t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped"
      ).length,
    })),
    critical_path: dag.criticalPathIds,
    frontier: frontier.map((n) => ({ code: n.code, state: n.state })),
    cycles: dag.cycles,
  };
  out(summary, json);
}

async function claimNextTask(
  store: Awaited<ReturnType<typeof openStoreFor>>,
  bundle: LoadedPlanBundle,
  next: { code: string; urn: string },
  args: ParsedArgs,
  repoRoot: string
): Promise<boolean> {
  const target = allTasks(bundle).find((t) => t.code === next.code);
  const targetPaths = target
    ? [...target.governance.owner_files, ...(target.governance.owner_globs ?? [])]
    : undefined;
  const baselineDirtyFiles = await captureBaselineDirtyFiles(repoRoot, { targetPaths });
  const claim = await claimTaskLease(store, {
    taskUrn: next.urn,
    agentRuntime: (args.flags.agent as string | undefined) ?? "cli",
    sessionId: (args.flags.session as string | undefined) ?? `cli-${Date.now()}`,
    modelTier: target?.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
    repoRoot,
    baselineDirtyFiles,
  });
  return claim.ok;
}

export async function cmdNext(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const bundle = await firstBundle(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined));
  const store = await openStoreFor(repoRoot);
  try {
    const dag = buildWorkGraphDag(allTasks(bundle));
    const next = selectDisjointFrontier(dag, 4)[0];
    if (!next) {
      out({ ready: false, reason: "no ready task" }, json);
      return;
    }
    const brief = compileCognitiveMicroBrief(store, bundle, next.code);
    if (args.flags.claim) {
      const claimed = await claimNextTask(store, bundle, next, args, repoRoot);
      out({ ready: true, claimed, task: next.code, brief }, json);
      return;
    }
    out({ ready: true, task: next.code, brief }, json);
  } finally {
    store.close();
  }
}

export async function cmdRecall(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const query = args.positional.join(" ");
  if (!query) fail("recall requires <query>");
  const store = await openStoreFor(repoRoot);
  try {
    const result = await hybridRecall(store, { query });
    out(result, json);
  } finally {
    store.close();
  }
}

export async function cmdImpact(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const target = args.positional[0];
  if (!target) fail("impact requires <file-or-urn>");
  const store = await openStoreFor(repoRoot);
  try {
    out(queryBlastRadiusImpact(store, target), json);
  } finally {
    store.close();
  }
}

export async function cmdClaim(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  if (!taskId) fail("claim requires <task-id>");
  const { bundle, task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const store = await openStoreFor(repoRoot);
  try {
    const targetPaths = [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])];
    const baselineDirtyFiles = await captureBaselineDirtyFiles(repoRoot, { targetPaths });
    const result = await claimTaskLease(store, {
      taskUrn: task.urn,
      agentRuntime: (args.flags.agent as string | undefined) ?? "cli",
      sessionId: (args.flags.session as string | undefined) ?? `cli-${Date.now()}`,
      modelTier: task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
      repoRoot,
      baselineDirtyFiles,
    });
    out(result, json);
    if (!result.ok) process.exitCode = 1;
  } finally {
    store.close();
  }
}

export async function cmdVerify(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  if (!taskId) fail("verify requires <task-id>");
  const { task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const results = await executeVerifyCommands(
    task.verification.commands.map((c) => ({
      cmd: c.cmd,
      ...(c.cwd !== undefined ? { cwd: c.cwd } : {}),
      expectedExitCode: c.expected_exit_code,
      ...(c.expected_output !== undefined ? { expectedOutput: c.expected_output } : {}),
    })),
    { cwd: repoRoot }
  );
  const ok = results.every((r) => r.exitCode === r.expectedExitCode);
  out({ ok, results }, json);
  if (!ok) process.exitCode = 1;
}

export async function cmdComplete(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  if (!taskId) fail("complete requires <task-id>");
  const { bundle, task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const store = await openStoreFor(repoRoot);
  try {
    const activeLease = !args.flags.session ? getActiveLease(store, task.urn) : undefined;
    const sessionId = (args.flags.session as string | undefined) ?? activeLease?.session_id ?? `cli-${Date.now()}`;
    const result = await completeMicroTask(store, repoRoot, bundle.manifest.plan_id, task.code, {
      sessionId,
      agentRuntime: (args.flags.agent as string | undefined) ?? activeLease?.agent_runtime ?? "cli",
      autoCommit: args.flags.commit === true,
      requireCleanScope: bundle.manifest.execution_policy.require_clean_scope,
    });
    out(result, json);
    if (!result.ok) process.exitCode = 1;
  } finally {
    store.close();
  }
}

export async function cmdFail(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  const reason = args.flags.reason as string | undefined;
  if (!taskId || !reason) fail("fail requires <task-id> --reason <msg>");
  const { bundle, task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const store = await openStoreFor(repoRoot);
  try {
    await recordMicroTaskFailure(store, repoRoot, bundle.manifest.plan_id, task.code, {
      taskCode: task.code,
      planId: bundle.manifest.plan_id,
      verifyResults: [],
      scopeCheck: { ok: false, ownedChanged: [], outOfScopeFiles: [] },
      attemptNumber: task.lifecycle.attempts + 1,
      reason,
    });
    out({ ok: true, task_id: task.code, reason }, json);
  } finally {
    store.close();
  }
}

export async function cmdBlock(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  const reason = args.flags.reason as string | undefined;
  if (!taskId || !reason) fail("block requires <task-id> --reason <msg>");
  const { bundle, task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const store = await openStoreFor(repoRoot);
  try {
    await blockTask(store, repoRoot, bundle.manifest.plan_id, task.code, {
      reason,
      attempts: task.lifecycle.attempts,
      modelTier: task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
    });
    out({ ok: true, task_id: task.code, blocked: true, reason }, json);
  } finally {
    store.close();
  }
}

export async function cmdSleep(repoRoot: string, json: boolean): Promise<void> {
  const store = await openStoreFor(repoRoot);
  try {
    out(runNonRemSleepConsolidation(store), json);
  } finally {
    store.close();
  }
}

