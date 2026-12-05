/**
 * CLI Serve & Maintenance Commands
 *
 * Contains: serve, mcp, observatory, registry, ask,
 * and maintenance: sync, reconcile, intake, export-swarm, doctor.
 * Extracted from cli.ts for maintainability.
 */

import { readFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { openBrainStore } from "./brain/storage.js";
import { initializeBrainSchema } from "./brain/schema.js";
import { collectObservatorySnapshot } from "./server/discovery.js";
import { startObservatoryServer } from "./server/observatory-server.js";
import { defaultPidFilePath, isCompiledBinary } from "./server/service-manager.js";
import { loadOrScanRegistry, pickDefaultWorkspace } from "./server/workspace-registry.js";
import { analyzeWorkspaceWithAi, type AnalysisMode } from "./server/ai-advisor.js";
import { runStdioServer } from "./mcp/stdio-server.js";
import { exportSwarmWaveManifest } from "./adapters/swarm.adapter.js";
import { parseGitHubIssueToIntakeDraft } from "./adapters/github.adapter.js";
import { reconcilePlan } from "./reconciliation/index.js";
import { sha256Hex } from "./core/redaction.js";
import { runNonRemSleepConsolidation } from "./brain/episodic-memory.js";
import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import type { LoadedPlanBundle, PlanTaskIR } from "./core/types.js";
import type { ParsedArgs } from "./cli.js";
import { formatLintText } from "./cli-help.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ---------------------------------------------------------------------------
// Shared helpers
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

async function openStoreFor(repoRoot: string) {
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  const store = await openBrainStore({ dbPath });
  initializeBrainSchema(store);
  return store;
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

export function openBrowserUrl(url: string): void {
  if (process.platform === "win32") {
    spawnSync("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", windowsHide: true });
  } else if (process.platform === "darwin") {
    spawnSync("open", [url], { stdio: "ignore" });
  } else {
    spawnSync("xdg-open", [url], { stdio: "ignore" });
  }
}

function openBrowserIfRequested(url: string, shouldOpen: boolean): void {
  if (!shouldOpen) return;
  openBrowserUrl(url);
}

async function checkAlreadyRunning(url: string, args: ParsedArgs, json: boolean): Promise<boolean> {
  if (await probeHealthUrl(url)) {
    openBrowserIfRequested(url, args.flags.open === true);
    out(json ? { ok: true, alreadyRunning: true, url } : `plan-taskos observatory already running on ${url}`, json);
    return true;
  }
  return false;
}

function handleIfNotRunning(url: string, args: ParsedArgs, json: boolean): boolean {
  const ifNotRunning = args.flags["if-not-running"] === true;
  if (ifNotRunning && args.flags.daemon !== true) {
    out(
      json
        ? { ok: true, alreadyRunning: false, url }
        : `plan-taskos observatory not running on ${url} (--if-not-running; nothing to do)`,
      json
    );
    return true;
  }
  return false;
}

async function startDaemonMode(
  url: string,
  args: ParsedArgs,
  repoRoot: string,
  json: boolean,
): Promise<void> {
  const port = args.flags.port ? Number(args.flags.port) : 4550;
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const portArg = String(port);
  const hostArg = String(host);
  const cliEntry = join(__dirname, "cli.js");
  const childArgs = isCompiledBinary()
    ? ["serve", "--port", portArg, "--host", hostArg, "--repo", repoRoot]
    : [cliEntry, "serve", "--port", portArg, "--host", hostArg, "--repo", repoRoot];
  const child = spawn(process.execPath, childArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await probeHealthUrl(url)) {
      openBrowserIfRequested(url, args.flags.open === true);
      out(
        json
          ? { ok: true, daemon: true, url, repoRoot }
          : `plan-taskos observatory daemon started on ${url} (repo=${repoRoot})`,
        json
      );
      return;
    }
  }
  out(
    json
      ? { ok: true, daemon: true, url, repoRoot, starting: true }
      : `plan-taskos observatory daemon launching on ${url}`,
    json
  );
}

async function startForegroundMode(
  url: string,
  args: ParsedArgs,
  repoRoot: string,
  json: boolean,
  allowWrite: boolean,
): Promise<void> {
  const store = await openStoreFor(repoRoot);
  const uiDistDir = join(__dirname, "..", "ui", "dist");
  const registry = loadOrScanRegistry();
  const handle = await startObservatoryServer({
    repoRoot,
    store,
    port: Number(args.flags.port ?? 4550),
    host: (args.flags.host as string | undefined) ?? "127.0.0.1",
    uiDistDir,
    registry,
    pidFilePath: defaultPidFilePath(),
    mcpAllowWrite: allowWrite,
  });
  process.stdout.write(
    `plan-taskos observatory listening on ${handle.url} ` +
      `(repo=${repoRoot}, workspaces=${registry.entries.length})\n`
  );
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

function isLoopbackHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase();
  return (
    trimmed === "127.0.0.1" ||
    trimmed === "localhost" ||
    trimmed === "::1" ||
    trimmed.startsWith("127.") ||
    trimmed === "[::1]"
  );
}

export async function cmdServe(explicitRepo: string | undefined, args: ParsedArgs, json: boolean): Promise<void> {
  const port = args.flags.port ? Number(args.flags.port) : 4550;
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const allowWrite = args.flags["allow-write"] === true;

  if (!isLoopbackHost(host)) {
    const allowExternal =
      args.flags["allow-external"] === true ||
      args.flags["allow-remote"] === true ||
      args.flags["insecure-host"] === true;
    if (!allowExternal) {
      const errMsg =
        `Refusing to bind Observatory server to non-loopback host '${host}' without explicit opt-in. ` +
        `Binding to external interfaces exposes plan and task controls to the network without authentication. ` +
        `Pass --allow-external or --allow-remote to confirm.`;
      if (json) {
        out({ ok: false, error: "NON_LOOPBACK_BIND_FORBIDDEN", message: errMsg }, true);
      } else {
        fail(errMsg);
      }
      process.exitCode = 1;
      return;
    }
    process.stderr.write(
      `[SECURITY WARNING] Observatory server binding to non-loopback host '${host}'. Network access is unauthenticated.\n`
    );
  }

  const url = `http://${host}:${port}`;

  if (await checkAlreadyRunning(url, args, json)) return;
  if (handleIfNotRunning(url, args, json)) return;

  const registry = loadOrScanRegistry();
  const repoRoot = pickDefaultWorkspace(registry, explicitRepo);

  if (args.flags.daemon === true) {
    await startDaemonMode(url, args, repoRoot, json);
    return;
  }

  await startForegroundMode(url, args, repoRoot, json, allowWrite);
}

export async function cmdMcp(repoRoot: string, args: ParsedArgs): Promise<void> {
  await runStdioServer({ repoRoot, allowWrite: args.flags["allow-write"] === true });
}

export async function cmdRegistry(args: ParsedArgs, json: boolean): Promise<void> {
  const action = args.positional[0] ?? "list";
  const registry = loadOrScanRegistry({ forceScan: action === "scan" });
  if (json) {
    out(registry, true);
    return;
  }
  const lines = registry.entries.map(
    (e) =>
      `${e.kind.padEnd(9)} ${e.path} | plans=[${e.planIds.join(",")}] git=${e.gitRepoCount}`
  );
  process.stdout.write(`${lines.join("\n") || "no workspaces discovered"}\n`);
}

export async function cmdAsk(explicitRepo: string | undefined, args: ParsedArgs, json: boolean): Promise<void> {
  const mode = ((args.flags.mode as string | undefined) ?? "ask") as AnalysisMode;
  const prompt = args.positional.join(" ").trim();
  const planId = args.flags.plan as string | undefined;
  const repoRoot = explicitRepo ?? pickDefaultWorkspace(loadOrScanRegistry());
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

export async function cmdSync(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const target = ((args.flags.target as string | undefined) ?? "md").trim();
  const check = args.flags.check === true;

  if (target === "cloud") {
    const { runSyncCommand } = await import("./sync/index.js");
    await runSyncCommand({ repoRoot, positional: args.positional, flags: args.flags, json });
    return;
  }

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
    const report = analyzeDocsImpact(allTasks(bundle));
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

export async function cmdReconcile(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const planId = (args.flags.plan as string | undefined) ?? args.positional[0];
  if (!planId) fail("reconcile requires --plan <id> or <plan-id>");
  const targetFlag = args.flags.target as string | undefined;
  const targets = targetFlag ? targetFlag.split(",").map((value) => value.trim()).filter(Boolean) : undefined;
  const report = await reconcilePlan(repoRoot, planId, { targets });
  out(report, json);
  if (!report.clean) process.exitCode = 2;
}

export async function cmdIntake(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const issuePath = args.flags["github-issue"] as string | undefined;
  if (!issuePath) fail("intake requires --github-issue <json-path>");
  const raw = await readFile(resolve(repoRoot, issuePath), "utf8");
  const issue = JSON.parse(raw) as {
    issueNumber: number;
    title: string;
    body: string;
    labels: string[];
    state: "open" | "closed";
  };
  const draft = parseGitHubIssueToIntakeDraft(issue, (args.flags.plan as string | undefined) ?? "intake", {
    org: (args.flags.org as string | undefined) ?? "local",
    name: (args.flags["repo-name"] as string | undefined) ?? "repo",
  });
  out(draft, json);
}

export async function cmdExportSwarm(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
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
