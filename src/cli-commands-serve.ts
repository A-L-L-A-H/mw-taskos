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
import { validatePlanBundle } from "./core/validator.js";
import { proveDisjointOwnership } from "./core/disjoint-prover.js";
import { buildWorkGraphDag } from "./core/dag.js";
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

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export async function cmdServe(explicitRepo: string | undefined, args: ParsedArgs, json: boolean): Promise<void> {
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
    out(
      json
        ? { ok: true, alreadyRunning: false, url }
        : `plan-taskos observatory not running on ${url} (--if-not-running; nothing to do)`,
      json
    );
    return;
  }

  const registry = loadOrScanRegistry();
  const repoRoot = pickDefaultWorkspace(registry, explicitRepo);

  if (args.flags.daemon === true) {
    const childArgs = isCompiledBinary()
      ? ["serve", "--port", String(port), "--host", host, "--repo", repoRoot]
      : [__filename, "serve", "--port", String(port), "--host", host, "--repo", repoRoot];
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

export async function cmdDoctor(repoRoot: string, json: boolean): Promise<void> {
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
      checks.push({
        name: "brain:integrity",
        ok: integrity?.integrity_check === "ok",
        detail: integrity?.integrity_check ?? "unknown",
      });
      const proofs = store.all(
        "SELECT envelope_sha256, merkle_root FROM proof_ledger;"
      ) as Array<{ envelope_sha256: string; merkle_root: string }>;
      checks.push({
        name: "brain:proofs",
        ok: proofs.every(
          (p) => typeof p.envelope_sha256 === "string" && p.envelope_sha256.length === 64
        ),
        detail: `${proofs.length} proof(s), ${proofs.filter((p) => !p.merkle_root).length} without merkle_root`,
      });
      const staleLeases = store.all(
        "SELECT COUNT(*) AS c FROM leases WHERE released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');"
      ) as Array<{ c: number }>;
      checks.push({
        name: "brain:leases",
        ok: (staleLeases[0]?.c ?? 0) === 0,
        detail: `${staleLeases[0]?.c ?? 0} stale lease(s)`,
      });
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({ name: "brain:open", ok: false, detail: `${(e as Error).message} (${dbPath})` });
  }

  const ok = checks.every((c) => c.ok);
  out(
    json ? { ok, checks } : checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.name} — ${c.detail}`).join("\n"),
    json
  );
  if (!ok) process.exitCode = 1;
}