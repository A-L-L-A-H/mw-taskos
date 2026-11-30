#!/usr/bin/env node
/**
 * T32 — `plan-taskos` CLI Binary.
 *
 * Zero-dependency argument parser + subcommands. Works offline in ANY Git
 * repository with zero MoonWitness-specific runtime dependencies.
 *
 * Commands:
 *   init <plan-id> --title <t>        scaffold a new plan bundle
 *   lint [plan-id]                    AJV + spec parity + disjoint prover + cycles + proofs
 *   reindex                           rebuild .plan/.brain/taskos.sqlite from Git shards
 *   dag [plan-id]                     wave stats + frontier + Boss Critical Path
 *   next [plan-id] [--claim ...]      O(1) Cognitive Micro-Brief for next ready task
 *   recall <query>                    hybrid BM25+Ollama Brain recall
 *   impact <file-or-urn>              2-hop blast radius
 *   claim <task-id>                   claim a task lease
 *   verify <task-id>                  run verify commands
 *   verify-workspace [plan-id]        cross-repo composite verifier
 *   complete <task-id> [--commit]     seal proof + optional atomic commit
 *   fail <task-id> --reason <msg>     record failure
 *   block <task-id> --reason <msg>    mark blocked
 *   sleep                             Non-REM episodic consolidation
 *   sync [--target ...] [--check]     run Split-Authority projection adapters
 *   reconcile [plan-id]               read-only authority/projection audit
 *   intake --github-issue <json>      convert GitHub issue JSON into intake draft
 *   export-swarm [plan-id]            disjoint /swarm briefs
 *   doctor                            local health check (brain, proof, DAG, leases)
 *   mcp [--allow-write]               start stdio JSON-RPC MCP server
 *
 * Global flags: --json, --plan <id>, --repo <path>, --check, --apply
 */

import { spawn, spawnSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import { sha256Hex } from "./core/redaction.js";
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
import { cmdCompileSpec, cmdStatus, cmdTaskAdd, cmdWaveAdd } from "./cli-authoring.js";
import { cmdHeartbeat, cmdLease, cmdWatch, cmdVerifyWorkspace } from "./cli-ops.js";
import { cmdSwarm } from "./cli-swarm.js";
import { cmdService, cmdSetup } from "./cli-setup.js";
import { collectObservatorySnapshot } from "./server/discovery.js";
import { startObservatoryServer } from "./server/observatory-server.js";
import { defaultPidFilePath, isCompiledBinary } from "./server/service-manager.js";
import { loadOrScanRegistry, pickDefaultWorkspace } from "./server/workspace-registry.js";
import { analyzeWorkspaceWithAi, type AnalysisMode } from "./server/ai-advisor.js";
import { exportSwarmWaveManifest } from "./adapters/swarm.adapter.js";
import { parseGitHubIssueToIntakeDraft } from "./adapters/github.adapter.js";
import { runStdioServer } from "./mcp/stdio-server.js";
import type { LoadedPlanBundle, PlanTaskIR } from "./core/types.js";
import { reconcilePlan } from "./reconciliation/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

interface ParsedArgs {
  readonly command: string;
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      // `--claim` is a boolean switch (e.g. `next --claim <plan-id>`), never a value flag
      if (key === "claim") {
        flags[key] = true;
      } else if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else if (!command) {
      command = arg;
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, flags };
}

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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdInit(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = args.positional[0];
  if (!planId) fail("init requires <plan-id>");
  const title = (args.flags.title as string | undefined) ?? planId;

  const planDir = join(repoRoot, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(planDir, "specs"), { recursive: true });
  await mkdir(join(repoRoot, ".plan"), { recursive: true });

  const manifest = {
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
    waves: [{ id: "W0", title: "Wave 0", wave_file: `.plan/${planId}/waves/W0.json`, depends_on: [] }],
    documents: [],
  };
  await writeFile(join(planDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  const wave = {
    schema_version: "1.0.0",
    plan_id: planId,
    wave_id: "W0",
    title: "Wave 0",
    tasks: [],
  };
  await writeFile(join(planDir, "waves", "W0.json"), JSON.stringify(wave, null, 2), "utf8");

  await writeFile(
    join(planDir, "specs", "W0.md"),
    `# Wave 0 Spec — ${title}\n\nDescribe the wave spec here.\n`,
    "utf8"
  );

  await writeFile(
    join(planDir, `ADR-001-${planId}.md`),
    `# ADR-001 — ${title}\n\n## Status\n\naccepted\n\n## Context\n\nWhy this plan exists.\n\n## Decision\n\nWhat was decided.\n`,
    "utf8"
  );

  const master = [
    `# ${title}`,
    "",
    `- **Plan ID:** \`${planId}\``,
    `- **Total Micro-Tasks:** \`0\``,
    `- **Target Branch:** \`main\``,
    "",
    "## Global Micro-Task Checklist",
    "",
    "### Wave W0 — Wave 0",
    "",
    "## Execution Progress Ledger",
    "",
    "",
  ].join("\n");
  await writeFile(join(repoRoot, ".plan", `${planId}.md`), master, "utf8");

  out({ ok: true, plan_id: planId, scaffolded: [".plan/" + planId] }, json);
}

async function cmdLint(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const bundles = planId ? [await loadPlanBundle(repoRoot, planId)] : await discoverPlans(repoRoot);
  const results: unknown[] = [];
  let ok = true;

  for (const bundle of bundles) {
    if (!bundle) continue;
    const validation = await validatePlanBundle(bundle);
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

function formatLintText(results: unknown[]): string {
  const lines: string[] = [];
  for (const r of results as Array<Record<string, unknown>>) {
    lines.push(`${r.ok ? "PASS" : "FAIL"} ${r.plan_id} (errors=${r.validation_errors}, conflicts=${r.ownership_conflicts}, cycles=${r.cycles})`);
  }
  return lines.join("\n");
}

async function cmdReindex(repoRoot: string, json: boolean): Promise<void> {
  const store = await openStoreFor(repoRoot);
  try {
    const result = await reindexBrainFromRepo(store, repoRoot);
    out(json ? result : `reindexed ${result.nodeCount} nodes / ${result.edgeCount} edges in ${result.durationMs}ms`, json);
  } finally {
    store.close();
  }
}

async function cmdDag(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const bundle = await firstBundle(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined));
  const dag = buildWorkGraphDag(allTasks(bundle));
  const frontier = selectDisjointFrontier(dag, 4);
  const summary = {
    plan_id: bundle.manifest.plan_id,
    waves: bundle.waves.map((w) => ({
      wave_id: w.wave_id,
      tasks: w.tasks.length,
      done: w.tasks.filter((t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped").length,
    })),
    critical_path: dag.criticalPathIds,
    frontier: frontier.map((n) => ({ code: n.code, state: n.state })),
    cycles: dag.cycles,
  };
  out(summary, json);
}

async function cmdNext(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const bundle = await firstBundle(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined));
  const store = await openStoreFor(repoRoot);
  try {
    const dag = buildWorkGraphDag(allTasks(bundle));
    const frontier = selectDisjointFrontier(dag, 4);
    const next = frontier[0];
    if (!next) {
      out({ ready: false, reason: "no ready task" }, json);
      return;
    }
    const brief = compileCognitiveMicroBrief(store, bundle, next.code);
    if (args.flags.claim) {
      const targetBundleTask = allTasks(bundle).find((t) => t.code === next.code);
      const targetPaths = targetBundleTask
        ? [...targetBundleTask.governance.owner_files, ...(targetBundleTask.governance.owner_globs ?? [])]
        : undefined;
      const baselineDirtyFiles = await captureBaselineDirtyFiles(repoRoot, { targetPaths });
      const claim = await claimTaskLease(store, {
        taskUrn: next.urn,
        agentRuntime: (args.flags.agent as string | undefined) ?? "cli",
        sessionId: (args.flags.session as string | undefined) ?? `cli-${Date.now()}`,
        modelTier: targetBundleTask?.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
        repoRoot,
        baselineDirtyFiles,
      });
      out({ ready: true, claimed: claim.ok, task: next.code, brief }, json);
      return;
    }
    out({ ready: true, task: next.code, brief }, json);
  } finally {
    store.close();
  }
}

async function cmdRecall(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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

async function cmdImpact(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const target = args.positional[0];
  if (!target) fail("impact requires <file-or-urn>");
  const store = await openStoreFor(repoRoot);
  try {
    out(queryBlastRadiusImpact(store, target), json);
  } finally {
    store.close();
  }
}

async function findTask(repoRoot: string, planId: string | undefined, taskId: string) {
  const bundle = await firstBundle(repoRoot, planId);
  const task = allTasks(bundle).find((t) => t.code === taskId || t.urn === taskId);
  if (!task) fail(`task not found: ${taskId}`);
  return { bundle, task };
}

async function cmdClaim(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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

async function cmdVerify(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const taskId = args.positional[0];
  if (!taskId) fail("verify requires <task-id>");
  const { task } = await findTask(repoRoot, args.flags.plan as string | undefined, taskId);
  const results = await executeVerifyCommands(
    task.verification.commands.map((c) => ({ cmd: c.cmd, expectedExitCode: c.expected_exit_code })),
    { cwd: repoRoot }
  );
  const ok = results.every((r) => r.exitCode === r.expectedExitCode);
  out({ ok, results }, json);
  if (!ok) process.exitCode = 1;
}

async function cmdComplete(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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

async function cmdFail(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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

async function cmdBlock(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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

async function cmdSleep(repoRoot: string, json: boolean): Promise<void> {
  const store = await openStoreFor(repoRoot);
  try {
    out(runNonRemSleepConsolidation(store), json);
  } finally {
    store.close();
  }
}

async function cmdSync(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const target = ((args.flags.target as string | undefined) ?? "md").trim();
  const check = args.flags.check === true;
  const bundle = await firstBundle(repoRoot, args.flags.plan as string | undefined);

  if (target === "md") {
    const { planMarkdownAdapter } = await import("./adapters/plan-md.adapter.js");
    const diff = await planMarkdownAdapter.planSync(bundle, { planRoot: repoRoot, checkOnly: check });
    out({ target, check, diff }, json);
    return;
  }

  if (target === "taskos") {
    const { projectBundleToTaskosV2 } = await import("./adapters/taskos-v2.adapter.js");
    const projection = projectBundleToTaskosV2(bundle);
    const hash = sha256Hex(JSON.stringify(projection));
    out({ target, check, diff: { added: [], changed: [], removed: [], content_hash: hash } }, json);
    return;
  }

  if (target === "docs") {
    const { analyzeDocsImpact } = await import("./adapters/docs.adapter.js");
    const report = analyzeDocsImpact(bundle.waves.flatMap((w) => w.tasks));
    const hash = sha256Hex(JSON.stringify(report));
    out({ target, check, diff: { added: [], changed: [], removed: [], content_hash: hash } }, json);
    return;
  }

  if (target === "github") {
    const { planGitHubOperations } = await import("./adapters/github.adapter.js");
    const ops = planGitHubOperations({
      bundle,
      context: {
        repoId: `${bundle.manifest.repo.org}/${bundle.manifest.repo.name}`,
        foldMode: (bundle.manifest.projections.github_fold_mode as "plan" | "wave") ?? "wave",
      },
    });
    const hash = sha256Hex(JSON.stringify(ops));
    out({ target, check, diff: { added: [], changed: [], removed: [], content_hash: hash } }, json);
    return;
  }

  if (target === "orm") {
    const { buildPlanSyncPayload } = await import("./adapters/orm-http.adapter.js");
    const payload = buildPlanSyncPayload(bundle);
    const hash = sha256Hex(JSON.stringify(payload));
    out({ target, check, diff: { added: [], changed: [], removed: [], content_hash: hash } }, json);
    return;
  }

  fail(`unknown sync target: ${target} (expected md|taskos|docs|github|orm)`);
}

async function cmdReconcile(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = (args.flags.plan as string | undefined) ?? args.positional[0];
  if (!planId) fail("reconcile requires --plan <id> or <plan-id>");
  const targetFlag = args.flags.target as string | undefined;
  const targets = targetFlag ? targetFlag.split(",").map((value) => value.trim()).filter(Boolean) : undefined;
  const report = await reconcilePlan(repoRoot, planId, { targets });
  out(report, json);
  if (!report.clean) process.exitCode = 2;
}

async function cmdIntake(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const issuePath = args.flags["github-issue"] as string | undefined;
  if (!issuePath) fail("intake requires --github-issue <json-path>");
  const raw = await readFile(resolve(repoRoot, issuePath), "utf8");
  const issue = JSON.parse(raw) as { issueNumber: number; title: string; body: string; labels: string[]; state: "open" | "closed" };
  const draft = parseGitHubIssueToIntakeDraft(issue, (args.flags.plan as string | undefined) ?? "intake", {
    org: (args.flags.org as string | undefined) ?? "local",
    name: (args.flags["repo-name"] as string | undefined) ?? "repo",
  });
  out(draft, json);
}

async function cmdExportSwarm(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const bundle = await firstBundle(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined));
  const store = await openStoreFor(repoRoot);
  try {
    const manifest = exportSwarmWaveManifest(store, bundle, {
      waveId: args.flags.wave as string | undefined,
      maxParallel: args.flags["max-parallel"] ? Number(args.flags["max-parallel"]) : undefined,
    });
    out(manifest, json);
  } finally {
    store.close();
  }
}

async function cmdDoctor(repoRoot: string, json: boolean): Promise<void> {
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  // 1. Plan bundles discoverable and lint-clean
  const bundles = await discoverPlans(repoRoot);
  for (const bundle of bundles) {
    const validation = await validatePlanBundle(bundle);
    const proof = proveDisjointOwnership(allTasks(bundle));
    const dag = buildWorkGraphDag(allTasks(bundle));
    checks.push({
      name: `plan:${bundle.manifest.plan_id}`,
      ok: validation.errors.length === 0 && proof.conflicts.length === 0 && dag.cycles.length === 0,
      detail: `errors=${validation.errors.length} conflicts=${proof.conflicts.length} cycles=${dag.cycles.length}`,
    });
  }

  // 2. Brain DB integrity and proof consistency
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  try {
    const store = await openStoreFor(repoRoot);
    try {
      const integrity = store.get("PRAGMA integrity_check;") as { integrity_check?: string } | undefined;
      checks.push({ name: "brain:integrity", ok: integrity?.integrity_check === "ok", detail: integrity?.integrity_check ?? "unknown" });
      const proofs = store.all("SELECT envelope_sha256, merkle_root FROM proof_ledger;") as Array<{ envelope_sha256: string; merkle_root: string }>;
      checks.push({
        name: "brain:proofs",
        ok: proofs.every((p) => typeof p.envelope_sha256 === "string" && p.envelope_sha256.length === 64),
        detail: `${proofs.length} proof(s), ${proofs.filter((p) => !p.merkle_root).length} without merkle_root`,
      });
      const staleLeases = store.all(
        "SELECT COUNT(*) AS c FROM leases WHERE released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');"
      ) as Array<{ c: number }>;
      checks.push({ name: "brain:leases", ok: (staleLeases[0]?.c ?? 0) === 0, detail: `${staleLeases[0]?.c ?? 0} stale lease(s)` });
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({ name: "brain:open", ok: false, detail: `${(e as Error).message} (${dbPath})` });
  }

  const ok = checks.every((c) => c.ok);
  out(json ? { ok, checks } : checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.name} — ${c.detail}`).join("\n"), json);
  if (!ok) process.exitCode = 1;
}

async function cmdMcp(repoRoot: string, args: ParsedArgs): Promise<void> {
  await runStdioServer({ repoRoot, allowWrite: args.flags["allow-write"] === true });
}

async function probeHealthUrl(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 750);
  try {
    const res = await fetch(`${url}/healthz`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function openBrowserIfRequested(url: string, shouldOpen: boolean): void {
  if (!shouldOpen) return;
  if (process.platform === "win32") {
    spawnSync("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", windowsHide: true });
  } else if (process.platform === "darwin") {
    spawnSync("open", [url], { stdio: "ignore" });
  } else {
    spawnSync("xdg-open", [url], { stdio: "ignore" });
  }
}

async function cmdServe(explicitRepo: string | undefined, args: ParsedArgs, json: boolean): Promise<void> {
  const port = args.flags.port ? Number(args.flags.port) : 4550;
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const url = `http://${host}:${port}`;

  const ifNotRunning = args.flags["if-not-running"] === true;

  if (await probeHealthUrl(url)) {
    openBrowserIfRequested(url, args.flags.open === true);
    out(json ? { ok: true, alreadyRunning: true, url } : `plan-taskos observatory already running on ${url}`, json);
    return;
  }
  if (ifNotRunning && args.flags.daemon !== true) {
    // Nothing running and we were only asked to ensure it is: exit cleanly.
    out(json ? { ok: true, alreadyRunning: false, url } : `plan-taskos observatory not running on ${url} (--if-not-running; nothing to do)`, json);
    return;
  }

  const registry = loadOrScanRegistry();
  const repoRoot = pickDefaultWorkspace(registry, explicitRepo);

  if (args.flags.daemon === true) {
    const childArgs = isCompiledBinary()
      ? ["serve", "--port", String(port), "--host", host, "--repo", repoRoot]
      : [__filename, "serve", "--port", String(port), "--host", host, "--repo", repoRoot];
    const child = spawn(process.execPath, childArgs, { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (await probeHealthUrl(url)) {
        openBrowserIfRequested(url, args.flags.open === true);
        out(json ? { ok: true, daemon: true, url, repoRoot } : `plan-taskos observatory daemon started on ${url} (repo=${repoRoot})`, json);
        return;
      }
    }
    out(json ? { ok: true, daemon: true, url, repoRoot, starting: true } : `plan-taskos observatory daemon launching on ${url}`, json);
    return;
  }

  const store = await openStoreFor(repoRoot);
  const uiDistDir = join(__dirname, "..", "ui", "dist");
  const handle = await startObservatoryServer({
    repoRoot,
    store,
    port,
    host,
    uiDistDir,
    registry,
    pidFilePath: defaultPidFilePath(),
  });
  process.stdout.write(`plan-taskos observatory listening on ${handle.url} (repo=${repoRoot}, workspaces=${registry.entries.length})\n`);
  openBrowserIfRequested(handle.url, args.flags.open === true);
  await new Promise<void>((resolveStop) => {
    const shutdown = () => {
      void handle.close().finally(() => {
        store.close();
        resolveStop();
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

async function cmdRegistry(args: ParsedArgs, json: boolean): Promise<void> {
  const action = args.positional[0] ?? "list";
  const registry = loadOrScanRegistry({ forceScan: action === "scan" });
  if (json) {
    out(registry, true);
    return;
  }
  const lines = registry.entries.map((e) => `${e.kind.padEnd(9)} ${e.path} | plans=[${e.planIds.join(",")}] git=${e.gitRepoCount}`);
  process.stdout.write(`${lines.join("\n") || "no workspaces discovered"}\n`);
}

async function cmdAsk(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const mode = ((args.flags.mode as string | undefined) ?? "ask") as AnalysisMode;
  const prompt = args.positional.join(" ").trim();
  const planId = args.flags.plan as string | undefined;
  const store = await openStoreFor(repoRoot);
  try {
    const snap = await collectObservatorySnapshot(store, repoRoot);
    const result = await analyzeWorkspaceWithAi(snap, { mode, prompt, planId });
    if (json) {
      out(result, true);
    } else if (!result.ok) {
      fail(result.error ?? "AI analysis failed");
    } else {
      process.stdout.write(`[${result.provider} · ${result.model} · ${result.latencyMs}ms]\n${result.answer}\n`);
    }
    if (!result.ok) process.exitCode = 1;
  } finally {
    store.close();
  }
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    printHelp();
    return;
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    process.stdout.write("@moonwitness/plan-taskos 1.0.0-rc.1\n");
    return;
  }

  const args = parseArgs(argv);
  const explicitRepo = args.flags.repo as string | undefined;
  const repoRoot = resolve(explicitRepo ?? process.cwd());
  const json = args.flags.json === true;

  switch (args.command) {
    case "init":
      return cmdInit(repoRoot, args, json);
    case "status": {
      const store = await openStoreFor(repoRoot);
      try {
        return await cmdStatus(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined), store, json);
      } finally {
        store.close();
      }
    }
    case "wave":
      if (args.positional[0] === "add") {
        return cmdWaveAdd(repoRoot, { positional: args.positional.slice(1), flags: args.flags }, json);
      }
      fail(`unknown wave subcommand: ${args.positional[0] ?? "(none)"}`);
    case "task":
      if (args.positional[0] === "add") {
        return cmdTaskAdd(repoRoot, { positional: args.positional.slice(1), flags: args.flags }, json);
      }
      fail(`unknown task subcommand: ${args.positional[0] ?? "(none)"}`);
    case "compile-spec":
      return cmdCompileSpec(repoRoot, args, json);
    case "lint":
      return cmdLint(repoRoot, args, json);
    case "reindex":
      return cmdReindex(repoRoot, json);
    case "dag":
      return cmdDag(repoRoot, args, json);
    case "next":
      return cmdNext(repoRoot, args, json);
    case "recall":
      return cmdRecall(repoRoot, args, json);
    case "impact":
      return cmdImpact(repoRoot, args, json);
    case "claim":
      return cmdClaim(repoRoot, args, json);
    case "verify":
      return cmdVerify(repoRoot, args, json);
    case "complete":
      return cmdComplete(repoRoot, args, json);
    case "fail":
      return cmdFail(repoRoot, args, json);
    case "block":
      return cmdBlock(repoRoot, args, json);
    case "sleep":
      return cmdSleep(repoRoot, json);
    case "sync":
      return cmdSync(repoRoot, args, json);
    case "reconcile":
      return cmdReconcile(repoRoot, args, json);
    case "intake":
      return cmdIntake(repoRoot, args, json);
    case "export-swarm":
      return cmdExportSwarm(repoRoot, args, json);
    case "swarm": {
      const store = await openStoreFor(repoRoot);
      try {
        return await cmdSwarm(repoRoot, args, store, json);
      } finally {
        store.close();
      }
    }
    case "heartbeat": {
      const store = await openStoreFor(repoRoot);
      try {
        return await cmdHeartbeat(repoRoot, args, store, json);
      } finally {
        store.close();
      }
    }
    case "lease": {
      const store = await openStoreFor(repoRoot);
      try {
        return await cmdLease(repoRoot, args, store, json);
      } finally {
        store.close();
      }
    }
    case "watch": {
      const store = await openStoreFor(repoRoot);
      try {
        return await cmdWatch(repoRoot, args, store, json);
      } finally {
        store.close();
      }
    }
    case "verify-workspace":
      return cmdVerifyWorkspace(repoRoot, args, json);
    case "serve":
      return cmdServe(explicitRepo, args, json);
    case "setup":
      return cmdSetup(explicitRepo, args, __filename, json);
    case "service":
      return cmdService(explicitRepo, args, __filename, json);
    case "registry":
      return cmdRegistry(args, json);
    case "ask":
      return cmdAsk(explicitRepo ? repoRoot : pickDefaultWorkspace(loadOrScanRegistry()), args, json);
    case "doctor":
      return cmdDoctor(repoRoot, json);
    case "mcp":
      return cmdMcp(repoRoot, args);
    default:
      fail(`unknown command: ${args.command} (run with --help)`);
  }
}

function printHelp(): void {
  process.stdout.write(
    [
      "plan-taskos — Cognitive WorkGraph OS CLI",
      "",
      "Usage: plan-taskos <command> [args] [flags]",
      "",
      "Commands:",
      "  init <plan-id> --title <t>     scaffold a new plan bundle",
      "  status [plan-id]               show wave completion, leases, and ready frontier",
      "  wave add <plan-id> --id <W>    append a wave JSON + spec markdown shard",
      "  task add <plan-id> --wave <W>  append a validated micro-task + spec section",
      "  compile-spec [plan-id] --from  compile a blueprint JSON into a full plan bundle",
      "  lint [plan-id]                 validate schemas, ownership disjointness, cycles",
      "  reindex                        rebuild .plan/.brain/taskos.sqlite from Git",
      "  dag [plan-id]                  wave stats, frontier, Boss Critical Path",
      "  next [plan-id] [--claim]       O(1) Cognitive Micro-Brief for next ready task",
      "  recall <query>                 hybrid BM25+Ollama Brain recall",
      "  impact <file-or-urn>           2-hop blast radius",
      "  claim <task-id>                claim a task lease",
      "  verify <task-id>               run the task's verify commands",
      "  complete <task-id> [--commit]  seal proof + optional atomic commit",
      "  fail <task-id> --reason <m>    record a failure",
      "  block <task-id> --reason <m>   mark a task blocked",
      "  sleep                          Non-REM episodic consolidation",
      "  sync [--target md|taskos|docs|github|orm] [--check]",
      "                                 run Split-Authority projection adapters",
      "  reconcile [plan-id] [--target local,taskos] [--json]",
      "                                 read-only authority/projection audit",
      "  intake --github-issue <path>   convert GitHub issue JSON into intake draft",
      "  export-swarm [plan-id] [--wave W1] [--max-parallel 4]",
      "                                 disjoint /swarm worker briefs",
      "  swarm <title|add|post|read|wait|status|model|thread|monitor|kill|runtimes>",
      "                                 universal vendor-agnostic multi-agent swarm OS",
      "  doctor                          local health check (brain/proof/DAG/leases)",
      "  verify-workspace [plan-id] [--strict] [--json]  cross-repo composite verifier (drift + plans + leases + protected + brain)",
      "  serve [--port 4550] [--daemon] [--if-not-running] [--open]",
      "                                  start OS-auto-discovering Observatory UI + Magpie AI",
      "  setup [--port 4550] [--dry-run] [--uninstall] [--no-service]",
      "                                  all-in-one owner onboarding (scan + AI + skills + MCP + autostart)",
      "  service [install|uninstall|status|start|stop|print-systemd]",
      "                                  manage Windows autostart / Linux systemd user service",
      "  registry [list|scan]            list or rescan OS repo/git/.plan workspaces",
      "  ask <question> [--mode <m>]     query local Magpie AI (127.0.0.1:3425/v1) on live plan",
      "  heartbeat <task> --agent <id>   record agent live status telemetry",
      "  lease [list|reap] [--force urn] inspect or reap expired/stalled task leases",
      "  watch [plan-id] [--once]        stream terminal DAG/frontier/agent watch",
      "  mcp [--allow-write]             start stdio JSON-RPC MCP server",
      "",
      "Global flags: --json, --plan <id>, --repo <path>, --check, --apply",
      "",
    ].join("\n")
  );
}

main().catch((e: Error) => {
  process.stderr.write(`fatal: ${e.message}\n`);
  process.exit(1);
});

// Re-exported for testability; unused directly here.
export { spawnSync, releaseTaskLease, __dirname as cliDir };
