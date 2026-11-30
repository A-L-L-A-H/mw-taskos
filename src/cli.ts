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

import { printHelp } from "./cli-help.js";
import {
  cmdInit,
  cmdLint,
  cmdReindex,
  cmdDag,
  cmdNext,
  cmdRecall,
  cmdImpact,
  cmdClaim,
  cmdVerify,
  cmdComplete,
  cmdFail,
  cmdBlock,
  cmdSleep,
} from "./cli-commands-exec.js";
import {
  cmdServe,
  cmdMcp,
  cmdRegistry,
  cmdAsk,
  cmdSync,
  cmdReconcile,
  cmdIntake,
  cmdExportSwarm,
  cmdDoctor,
} from "./cli-commands-serve.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

export interface ParsedArgs {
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

async function findTask(repoRoot: string, planId: string | undefined, taskId: string) {
  const bundle = await firstBundle(repoRoot, planId);
  const task = allTasks(bundle).find((t) => t.code === taskId || t.urn === taskId);
  if (!task) fail(`task not found: ${taskId}`);
  return { bundle, task };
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

main().catch((e: Error) => {
  process.stderr.write(`fatal: ${e.message}\n`);
  process.exit(1);
});

// Re-exported for testability; unused directly here.
export { spawnSync, releaseTaskLease, __dirname as cliDir };