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
import { dirname, isAbsolute, join, resolve } from "node:path";

import { openBrainStore } from "./brain/storage.js";
import { initializeBrainSchema } from "./brain/schema.js";
import { collectObservatorySnapshot } from "./server/discovery.js";
import { startObservatoryServer } from "./server/observatory-server.js";
import {
  defaultPidFilePath,
  isCompiledBinary,
} from "./server/service-manager.js";
import {
  loadOrScanRegistry,
  pickDefaultWorkspace,
} from "./server/workspace-registry.js";
import {
  analyzeWorkspaceWithAi,
  type AnalysisMode,
} from "./server/ai-advisor.js";
import { runStdioServer } from "./mcp/stdio-server.js";
import { exportSwarmWaveManifest } from "./adapters/swarm.adapter.js";
import { parseGitHubIssueToIntakeDraft } from "./adapters/github.adapter.js";
import { reconcilePlan } from "./reconciliation/index.js";
import { loadResolutionPolicy, resolveFindings } from "./reconciliation/resolver.js";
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

async function firstBundle(
  repoRoot: string,
  planId?: string,
): Promise<LoadedPlanBundle> {
  const bundle = planId
    ? await loadPlanBundle(repoRoot, planId)
    : ((await discoverPlans(repoRoot))[0] ?? null);
  if (!bundle)
    fail(`plan not found: ${planId ?? "(no plans discovered under .plan/)"}`);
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
    spawnSync("cmd.exe", ["/c", "start", "", url], {
      stdio: "ignore",
      windowsHide: true,
    });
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

async function checkAlreadyRunning(
  url: string,
  args: ParsedArgs,
  json: boolean,
): Promise<boolean> {
  if (await probeHealthUrl(url)) {
    openBrowserIfRequested(url, args.flags.open === true);
    out(
      json
        ? { ok: true, alreadyRunning: true, url }
        : `plan-taskos observatory already running on ${url}`,
      json,
    );
    return true;
  }
  return false;
}

function handleIfNotRunning(
  url: string,
  args: ParsedArgs,
  json: boolean,
): boolean {
  const ifNotRunning = args.flags["if-not-running"] === true;
  if (ifNotRunning && args.flags.daemon !== true) {
    out(
      json
        ? { ok: true, alreadyRunning: false, url }
        : `plan-taskos observatory not running on ${url} (--if-not-running; nothing to do)`,
      json,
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
    : [
        cliEntry,
        "serve",
        "--port",
        portArg,
        "--host",
        hostArg,
        "--repo",
        repoRoot,
      ];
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
        json,
      );
      return;
    }
  }
  out(
    json
      ? { ok: true, daemon: true, url, repoRoot, starting: true }
      : `plan-taskos observatory daemon launching on ${url}`,
    json,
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
      `(repo=${repoRoot}, workspaces=${registry.entries.length})\n`,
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

export type ServeBindingFailureCode =
  | "NON_LOOPBACK_BIND_FORBIDDEN"
  | "NON_LOOPBACK_REQUIRES_TRANSPORT_SECURITY";

export interface ServeBindingGuardResult {
  readonly ok: boolean;
  readonly code?: ServeBindingFailureCode;
  readonly message?: string;
  readonly warning?: string;
}

/**
 * Decide whether `serve` may bind the given host.
 *
 * Loopback is always allowed. Non-loopback binding needs an explicit opt-in and,
 * unless the operator accepts plaintext with `--insecure-host`, an explicit
 * transport-security acknowledgement (`--behind-tls`) so a reverse proxy that
 * terminates TLS is a conscious decision rather than an assumption.
 */
export function serveBindingGuard(
  host: string,
  flags: Readonly<Record<string, string | boolean>>,
): ServeBindingGuardResult {
  if (isLoopbackHost(host)) return { ok: true };
  const allowExternal =
    flags["allow-external"] === true || flags["allow-remote"] === true;
  const insecureHost = flags["insecure-host"] === true;
  const behindTls = flags["behind-tls"] === true;
  if (!allowExternal && !insecureHost) {
    return {
      ok: false,
      code: "NON_LOOPBACK_BIND_FORBIDDEN",
      message:
        `Refusing to bind Observatory server to non-loopback host '${host}' without explicit opt-in. ` +
        `Binding to external interfaces exposes plan and task controls to the network. ` +
        `Pass --allow-external --behind-tls behind a TLS-terminating proxy, ` +
        `or --insecure-host to accept plaintext deliberately.`,
    };
  }
  if (allowExternal && !behindTls && !insecureHost) {
    return {
      ok: false,
      code: "NON_LOOPBACK_REQUIRES_TRANSPORT_SECURITY",
      message:
        `Refusing to bind Observatory server to non-loopback host '${host}' without transport security. ` +
        `Add --behind-tls when a reverse proxy terminates TLS, or --insecure-host to accept plaintext.`,
    };
  }
  const warning = insecureHost
    ? `[SECURITY WARNING] Observatory server binding to non-loopback host '${host}' over plaintext HTTP. ` +
      `Mutating routes still require the per-boot X-TaskOS-Token.\n`
    : `[SECURITY INFO] Observatory server binding to non-loopback host '${host}'. ` +
      `Mutating routes require X-TaskOS-Token; transport encryption must be provided by the TLS-terminating proxy.\n`;
  return { ok: true, warning };
}

export async function cmdServe(
  explicitRepo: string | undefined,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const port = args.flags.port ? Number(args.flags.port) : 4550;
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const allowWrite = args.flags["allow-write"] === true;

  if (!isLoopbackHost(host)) {
    const guard = serveBindingGuard(host, args.flags);
    if (!guard.ok) {
      if (json) {
        out({ ok: false, error: guard.code, message: guard.message }, true);
      } else {
        fail(guard.message ?? "binding refused");
      }
      process.exitCode = 1;
      return;
    }
    if (guard.warning) process.stderr.write(guard.warning);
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

export async function cmdMcp(
  repoRoot: string,
  args: ParsedArgs,
): Promise<void> {
  await runStdioServer({
    repoRoot,
    allowWrite: args.flags["allow-write"] === true,
  });
}

export async function cmdRegistry(
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const action = args.positional[0] ?? "list";
  const registry = loadOrScanRegistry({ forceScan: action === "scan" });
  if (json) {
    out(registry, true);
    return;
  }
  const lines = registry.entries.map(
    (e) =>
      `${e.kind.padEnd(9)} ${e.path} | plans=[${e.planIds.join(",")}] git=${e.gitRepoCount}`,
  );
  process.stdout.write(`${lines.join("\n") || "no workspaces discovered"}\n`);
}

export async function cmdAsk(
  explicitRepo: string | undefined,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const mode = ((args.flags.mode as string | undefined) ??
    "ask") as AnalysisMode;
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
      process.stdout.write(
        `[${result.provider} · ${result.model} · ${result.latencyMs}ms]\n${result.answer}\n`,
      );
    }
    if (!result.ok) process.exitCode = 1;
  } finally {
    store.close();
  }
}

export async function cmdSync(
  repoRoot: string,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const target = ((args.flags.target as string | undefined) ?? "md").trim();
  const check = args.flags.check === true;

  if (target === "cloud") {
    const { runSyncCommand } = await import("./sync/index.js");
    await runSyncCommand({
      repoRoot,
      positional: args.positional,
      flags: args.flags,
      json,
    });
    return;
  }

  const bundle = await firstBundle(
    repoRoot,
    args.flags.plan as string | undefined,
  );

  if (target === "md") {
    const { planMarkdownAdapter } =
      await import("./adapters/plan-md.adapter.js");
    const diff = await planMarkdownAdapter.planSync(bundle, {
      planRoot: repoRoot,
      checkOnly: check,
    });
    out({ target, check, diff }, json);
    return;
  }

  if (target === "taskos") {
    const { projectBundleToTaskosV2 } =
      await import("./adapters/taskos-v2.adapter.js");
    const projection = projectBundleToTaskosV2(bundle);
    const hash = sha256Hex(JSON.stringify(projection));
    out(
      {
        target,
        check,
        diff: { added: [], changed: [], removed: [], content_hash: hash },
      },
      json,
    );
    return;
  }

  if (target === "docs") {
    const { analyzeDocsImpact } = await import("./adapters/docs.adapter.js");
    const report = analyzeDocsImpact(allTasks(bundle));
    const hash = sha256Hex(JSON.stringify(report));
    out(
      {
        target,
        check,
        diff: { added: [], changed: [], removed: [], content_hash: hash },
      },
      json,
    );
    return;
  }

  if (target === "github") {
    const { planGitHubOperations } =
      await import("./adapters/github.adapter.js");
    const ops = planGitHubOperations({
      bundle,
      context: {
        repoId: `${bundle.manifest.repo.org}/${bundle.manifest.repo.name}`,
        foldMode:
          (bundle.manifest.projections.github_fold_mode as "plan" | "wave") ??
          "wave",
      },
    });
    const hash = sha256Hex(JSON.stringify(ops));
    out(
      {
        target,
        check,
        diff: { added: [], changed: [], removed: [], content_hash: hash },
      },
      json,
    );
    return;
  }

  if (target === "orm") {
    const {
      applyHumanEditsToBrain,
      buildPlanSyncPayload,
      computePlanSyncDiff,
      fetchOrmPlanSyncSnapshot,
      postPlanSync,
    } = await import("./adapters/orm-http.adapter.js");
    const { loadTaskosConfig } = await import("./sync/config.js");

    const cfg = loadTaskosConfig();
    const rawApiUrl =
      (args.flags["api-url"] as string | undefined)?.trim() ||
      process.env.MW_API_URL?.trim() ||
      cfg.cloud?.url?.trim() ||
      "";
    const apiUrl = rawApiUrl
      ? rawApiUrl.replace(/\/+$/, "").endsWith("/api")
        ? rawApiUrl.replace(/\/+$/, "")
        : `${rawApiUrl.replace(/\/+$/, "")}/api`
      : "";
    const apiToken =
      (args.flags.token as string | undefined)?.trim() ||
      process.env.MW_API_TOKEN?.trim() ||
      cfg.cloud?.syncToken?.trim() ||
      "";
    const apply = args.flags.apply === true;
    const pull = args.flags.pull === true;
    const syncOrigin = args.flags.origin as
      "git" | "brain" | "board" | undefined;
    const baseRev = args.flags["base-rev"] as string | undefined;
    const syncMode = args.flags.full === true ? "full" : undefined;
    const pruneMissing =
      args.flags["prune-missing"] === true ? true : undefined;

    const payload = buildPlanSyncPayload(bundle, {
      ...(syncOrigin ? { sync_origin: syncOrigin } : {}),
      ...(baseRev ? { base_rev: baseRev } : {}),
      ...(syncMode ? { sync_mode: syncMode } : {}),
      ...(pruneMissing !== undefined ? { prune_missing: pruneMissing } : {}),
    });

    const httpHeaders: Record<string, string> = apiToken
      ? { authorization: `Bearer ${apiToken}` }
      : {};

    if (pull) {
      if (!apiUrl) {
        fail(
          "ORM sync --pull requires MW_API_URL, --api-url <url>, or configured cloud endpointUrl",
        );
      }
      const snapshot = await fetchOrmPlanSyncSnapshot(bundle.manifest.plan_id, {
        baseUrl: apiUrl,
        headers: httpHeaders,
      });
      if (!snapshot) {
        fail(
          `ORM plan snapshot not found for project '${bundle.manifest.plan_id}'`,
        );
      }
      const store = await openStoreFor(repoRoot);
      try {
        const pullResult = await applyHumanEditsToBrain(
          store,
          repoRoot,
          bundle.manifest.plan_id,
          snapshot,
        );
        out({ target, mode: "pull", result: pullResult }, json);
      } finally {
        store.close();
      }
      return;
    }

    if (apply) {
      if (!apiUrl) {
        fail(
          "ORM sync --apply requires MW_API_URL, --api-url <url>, or configured cloud endpointUrl",
        );
      }
      const res = await postPlanSync(payload, {
        baseUrl: apiUrl,
        headers: httpHeaders,
      });
      let parsedBody: unknown = res.body;
      try {
        parsedBody = JSON.parse(res.body) as unknown;
      } catch {
        // Keep raw body text when non-JSON
      }
      out(
        {
          target,
          mode: "apply",
          ok: res.ok,
          status: res.status,
          response: parsedBody,
        },
        json,
      );
      if (!res.ok) process.exitCode = 1;
      return;
    }

    if (apiUrl) {
      const observed = await fetchOrmPlanSyncSnapshot(bundle.manifest.plan_id, {
        baseUrl: apiUrl,
        headers: httpHeaders,
      });
      const diff = computePlanSyncDiff(payload, observed);
      out({ target, check: true, diff }, json);
      return;
    }

    // Read-only reconcile fallback: use a local ORM snapshot file when given.
    const snapshotFileFlag = (
      args.flags["snapshot-file"] as string | undefined
    )?.trim();
    if (snapshotFileFlag) {
      const { readOrmPlanSyncSnapshotFile } =
        await import("./adapters/orm-http.adapter.js");
      const snapshotPath = isAbsolute(snapshotFileFlag)
        ? snapshotFileFlag
        : resolve(repoRoot, snapshotFileFlag);
      const observed = await readOrmPlanSyncSnapshotFile(snapshotPath);
      const diff = computePlanSyncDiff(payload, observed);
      out({ target, check: true, source: "snapshot-file", diff }, json);
      return;
    }

    // Offline (no ORM endpoint, no snapshot file): report the canonical
    // payload hash so `--check` stays deterministic and network-free.
    const hash = sha256Hex(JSON.stringify(payload));
    out(
      {
        target,
        check,
        diff: { added: [], changed: [], removed: [], content_hash: hash },
      },
      json,
    );
    return;
  }

  fail(
    `unknown sync target: ${target} (expected md|taskos|docs|github|orm|cloud)`,
  );
}

export async function cmdReconcile(
  repoRoot: string,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const planId = (args.flags.plan as string | undefined) ?? args.positional[0];
  if (!planId) fail("reconcile requires --plan <id> or <plan-id>");
  const targetFlag = args.flags.target as string | undefined;
  const targets = targetFlag
    ? targetFlag
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : undefined;

  let ormSnapshot:
    | Awaited<
        ReturnType<
          typeof import("./adapters/orm-http.adapter.js").fetchOrmPlanSyncSnapshot
        >
      >
    | undefined;
  if (targets?.includes("orm")) {
    const { loadTaskosConfig } = await import("./sync/config.js");
    const cfg = loadTaskosConfig();
    const rawApiUrl =
      (args.flags["api-url"] as string | undefined)?.trim() ||
      process.env.MW_API_URL?.trim() ||
      cfg.cloud?.url?.trim() ||
      "";
    const apiUrl = rawApiUrl
      ? rawApiUrl.replace(/\/+$/, "").endsWith("/api")
        ? rawApiUrl.replace(/\/+$/, "")
        : `${rawApiUrl.replace(/\/+$/, "")}/api`
      : "";
    const apiToken =
      (args.flags.token as string | undefined)?.trim() ||
      process.env.MW_API_TOKEN?.trim() ||
      cfg.cloud?.syncToken?.trim() ||
      "";
    if (apiUrl) {
      const { fetchOrmPlanSyncSnapshot } =
        await import("./adapters/orm-http.adapter.js");
      ormSnapshot =
        (await fetchOrmPlanSyncSnapshot(planId, {
          baseUrl: apiUrl,
          headers: apiToken ? { authorization: `Bearer ${apiToken}` } : {},
        })) ?? undefined;
    }
  }

  const needsSwarm = targets?.includes("swarm") === true;
  const swarmStore = needsSwarm ? await openStoreFor(repoRoot) : undefined;
  try {
    const report = await reconcilePlan(repoRoot, planId, {
      targets,
      readers: {
        ...(ormSnapshot ? { ormSnapshot } : {}),
        ...(swarmStore ? { swarm: { store: swarmStore } } : {}),
      },
    });
    out(report, json);
    if (!report.clean) process.exitCode = 2;
  } finally {
    swarmStore?.close();
  }
}

/**
 * `plan-taskos resolve <plan-id> [--apply] [--policy <file>] [--target <planes>]`
 *
 * Runs the read-only reconciliation, then applies the ResolutionPolicy.
 * Dry-run by default: no repair is written unless `--apply` is passed.
 * Exit 0 when clean, 2 when unresolved escalations or errors remain,
 * 1 on a usage error.
 */
export async function cmdResolve(
  repoRoot: string,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const planId = (args.flags.plan as string | undefined) ?? args.positional[0];
  if (!planId) fail("resolve requires --plan <id> or <plan-id>");
  const targetFlag = args.flags.target as string | undefined;
  const targets = targetFlag
    ? targetFlag
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : undefined;

  const policyFile = args.flags.policy as string | undefined;
  let policy = await loadResolutionPolicy(repoRoot, planId);
  if (policyFile) {
    const raw = await readFile(resolve(repoRoot, policyFile), "utf8");
    const { parseResolutionPolicy } = await import("./reconciliation/resolver.js");
    policy = parseResolutionPolicy(JSON.parse(raw));
  }

  const report = await reconcilePlan(repoRoot, planId, { targets });
  const apply = args.flags.apply === true;
  const resolution = await resolveFindings(planId, report.findings, policy, {
    dryRun: !apply,
  });

  out(resolution, json);
  if (!resolution.clean) process.exitCode = 2;
}

export async function cmdIntake(
  repoRoot: string,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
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
  const draft = parseGitHubIssueToIntakeDraft(
    issue,
    (args.flags.plan as string | undefined) ?? "intake",
    {
      org: (args.flags.org as string | undefined) ?? "local",
      name: (args.flags["repo-name"] as string | undefined) ?? "repo",
    },
  );
  out(draft, json);
}

export async function cmdExportSwarm(
  repoRoot: string,
  args: ParsedArgs,
  json: boolean,
): Promise<void> {
  const bundle = await firstBundle(
    repoRoot,
    args.positional[0] ?? (args.flags.plan as string | undefined),
  );
  const store = await openStoreFor(repoRoot);
  try {
    const manifest = exportSwarmWaveManifest(store, bundle, {
      waveId: args.flags.wave as string | undefined,
      maxParallel: args.flags["max-parallel"]
        ? Number(args.flags["max-parallel"])
        : undefined,
    });
    out(manifest, json);
  } finally {
    store.close();
  }
}
