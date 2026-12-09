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
import { cmdPreflight } from "./cli-preflight.js";
import { cmdAutopilot } from "./runner/autopilot.js";
import { cmdSwarm } from "./cli-swarm.js";
import { cmdMesh } from "./cli-mesh.js";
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
import { APP_VERSION } from "./core/version.js";
import { reconcilePlan } from "./reconciliation/index.js";

import { printHelp, printCommandHelp } from "./cli-help.js";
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
import { cmdServe, cmdMcp, cmdRegistry, cmdAsk, cmdSync, cmdReconcile, cmdResolve, cmdIntake, cmdExportSwarm, openBrowserUrl } from "./cli-commands-serve.js";
import { cmdRelay } from "./cli-commands-relay.js";
import { cmdTunnel } from "./cli-commands-tunnel.js";
import { cmdIncome } from "./income/cli.js";
import { cmdDoctor } from "./cli-commands-doctor.js";
import { cmdNotify } from "./cli-commands-notify.js";
import { runSyncCommand } from "./sync/index.js";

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

const BOOLEAN_FLAGS = new Set([
  "help",
  "claim",
  "json",
  "commit",
  "daemon",
  "open",
  "if-not-running",
  "check",
  "apply",
  "strict",
  "once",
  "spawn",
  "allow-write",
  "dry-run",
  "all-messages",
  "no-service",
  "no-open",
  "no-start",
  "uninstall",
  "allow-external",
  "allow-remote",
  "insecure-host",
  "behind-tls",
  // NOTE: "verify" intentionally NOT boolean — `task add --verify <cmd>` takes a
  // value; `income ledger --verify` still works as truthy string. See allah-income-conflict-v1.
  // NOTE: "force" intentionally NOT boolean — `lease reap --force <task-urn>` takes
  // the target URN. A bare `--force` (no value) is rejected by cmdLease, never bound
  // as a SQLite parameter (see allah-lease-force-bind-v1).
]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        const rawVal = arg.slice(eqIdx + 1);
        flags[key] = rawVal === "true" ? true : rawVal === "false" ? false : rawVal;
        continue;
      }
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else if (!command) {
      command = arg;
    } else if (arg === "-h") {
      flags.h = true;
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

type CommandCtx = {
  repoRoot: string;
  explicitRepo: string | undefined;
  args: ParsedArgs;
  json: boolean;
};

async function withStore(
  repoRoot: string,
  fn: (store: Awaited<ReturnType<typeof openStoreFor>>) => Promise<void>
): Promise<void> {
  const store = await openStoreFor(repoRoot);
  try {
    await fn(store);
  } finally {
    store.close();
  }
}

const COMMANDS: Record<string, (ctx: CommandCtx) => Promise<void>> = {
  init: ({ repoRoot, args, json }) => cmdInit(repoRoot, args, json),
  status: ({ repoRoot, args, json }) =>
    withStore(repoRoot, (s) =>
      cmdStatus(repoRoot, args.positional[0] ?? (args.flags.plan as string | undefined), s, json)
    ),
  wave: async ({ repoRoot, args, json }) => {
    if (args.positional[0] === "add") {
      return cmdWaveAdd(repoRoot, { positional: args.positional.slice(1), flags: args.flags }, json);
    }
    fail(`unknown wave subcommand: ${args.positional[0] ?? "(none)"}`);
  },
  task: async ({ repoRoot, args, json }) => {
    if (args.positional[0] === "add") {
      return cmdTaskAdd(repoRoot, { positional: args.positional.slice(1), flags: args.flags }, json);
    }
    fail(`unknown task subcommand: ${args.positional[0] ?? "(none)"}`);
  },
  "compile-spec": ({ repoRoot, args, json }) => cmdCompileSpec(repoRoot, args, json),
  lint: ({ repoRoot, args, json }) => cmdLint(repoRoot, args, json),
  reindex: ({ repoRoot, json }) => cmdReindex(repoRoot, json),
  dag: ({ repoRoot, args, json }) => cmdDag(repoRoot, args, json),
  next: ({ repoRoot, args, json }) => cmdNext(repoRoot, args, json),
  recall: ({ repoRoot, args, json }) => cmdRecall(repoRoot, args, json),
  impact: ({ repoRoot, args, json }) => cmdImpact(repoRoot, args, json),
  claim: ({ repoRoot, args, json }) => cmdClaim(repoRoot, args, json),
  verify: ({ repoRoot, args, json }) => cmdVerify(repoRoot, args, json),
  complete: ({ repoRoot, args, json }) => cmdComplete(repoRoot, args, json),
  fail: ({ repoRoot, args, json }) => cmdFail(repoRoot, args, json),
  block: ({ repoRoot, args, json }) => cmdBlock(repoRoot, args, json),
  sleep: ({ repoRoot, json }) => cmdSleep(repoRoot, json),
  sync: ({ repoRoot, args, json }) => cmdSync(repoRoot, args, json),
  "cloud-sync": async ({ repoRoot, args, json }) => {
    await runSyncCommand({ repoRoot, positional: args.positional, flags: args.flags, json });
  },
  reconcile: ({ repoRoot, args, json }) => cmdReconcile(repoRoot, args, json),
  resolve: ({ repoRoot, args, json }) => cmdResolve(repoRoot, args, json),
  income: ({ repoRoot, args, json }) =>
    withStore(repoRoot, async (s) => {
      cmdIncome(repoRoot, { positional: args.positional, flags: args.flags }, s, json);
    }),
  intake: ({ repoRoot, args, json }) => cmdIntake(repoRoot, args, json),
  "export-swarm": ({ repoRoot, args, json }) => cmdExportSwarm(repoRoot, args, json),
  swarm: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdSwarm(repoRoot, args, s, json)),
  mesh: ({ repoRoot, args, json }) => cmdMesh(repoRoot, args, json),
  heartbeat: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdHeartbeat(repoRoot, args, s, json)),
  lease: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdLease(repoRoot, args, s, json)),
  watch: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdWatch(repoRoot, args, s, json)),
  "verify-workspace": ({ repoRoot, args, json }) => cmdVerifyWorkspace(repoRoot, args, json),
  serve: ({ explicitRepo, args, json }) => cmdServe(explicitRepo, args, json),
  setup: ({ explicitRepo, args, json }) => cmdSetup(explicitRepo, args, __filename, json),
  service: ({ explicitRepo, args, json }) => cmdService(explicitRepo, args, __filename, json),
  relay: ({ repoRoot, args, json }) => cmdRelay(repoRoot, args, json),
  tunnel: ({ repoRoot, args, json }) => cmdTunnel(repoRoot, args, json),
  registry: ({ args, json }) => cmdRegistry(args, json),
  ask: ({ explicitRepo, repoRoot, args, json }) =>
    cmdAsk(explicitRepo ? repoRoot : pickDefaultWorkspace(loadOrScanRegistry()), args, json),
  doctor: ({ repoRoot, json }) => cmdDoctor(repoRoot, json),
  notify: ({ args, json }) => cmdNotify({ flags: args.flags, positional: args.positional, json }),
  preflight: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdPreflight(repoRoot, args, s, json)),
  autopilot: ({ repoRoot, args, json }) => withStore(repoRoot, (s) => cmdAutopilot(repoRoot, args, s, json)),
  mcp: ({ repoRoot, args }) => cmdMcp(repoRoot, args),
};

async function runCrayonQuickLauncher(): Promise<void> {
  const url = "http://127.0.0.1:4550";
  process.stdout.write(
    [
      "================================================================",
      `  TASKOS: BUKU GAMBAR 24 CRAYON (v${APP_VERSION})`,
      "  Mewarnai di dalam garis. 24 Agen AI akur di satu buku gambar.",
      "================================================================",
      `  Membuka Panggung Pameran Riot di ${url}/?tab=riot ...`,
      "  Tips: jalankan `plan-taskos --help` di terminal untuk semua perintah.",
      "",
    ].join("\n"),
  );
  await cmdServe(undefined, { command: "serve", positional: [], flags: { daemon: true } }, false);
  openBrowserUrl(`${url}/?tab=riot`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 && isCompiledBinary() && process.stdin.isTTY) {
    await runCrayonQuickLauncher();
    return;
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    printHelp();
    return;
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    process.stdout.write(`@moonwitness/plan-taskos ${APP_VERSION}\n`);
    return;
  }

  const args = parseArgs(argv);
  const explicitRepo = args.flags.repo as string | undefined;
  const repoRoot = resolve(explicitRepo ?? process.cwd());
  const json = args.flags.json === true;

  // Intercept --help / -h for subcommands before dispatching side effects.
  const helpFlag = args.flags.help === true || args.flags.h === true;
  const positionalHelp = args.positional.includes("--help") || args.positional.includes("-h");
  if (helpFlag || positionalHelp) {
    printCommandHelp(args.command);
    return;
  }

  const handler = COMMANDS[args.command];
  if (!handler) fail(`unknown command: ${args.command} (run with --help)`);
  await handler({ repoRoot, explicitRepo, args, json });
}

main().catch((e: Error) => {
  process.stderr.write(`fatal: ${e.message}\n`);
  process.exit(1);
});

// Re-exported for testability; unused directly here.
export { spawnSync, releaseTaskLease, __dirname as cliDir };