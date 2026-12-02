/**
 * @moonwitness/plan-taskos — `runSyncCommand` CLI Entry Point
 *
 * Ready for wiring into `src/cli.ts` (or `src/cli-commands-serve.ts` under `--target cloud`).
 */

import { resolve } from "node:path";
import { runCloudSync } from "./client.js";
import { loadTaskosConfig } from "./config.js";
import { defaultSyncStatePath, loadSyncState } from "./queue.js";
import type { SyncDirection, SyncEngineResult, TaskVisibility } from "./types.js";

export interface RunSyncCommandArgs {
  readonly repoRoot?: string;
  readonly positional?: readonly string[];
  readonly flags?: Readonly<Record<string, string | boolean>>;
  readonly json?: boolean;
  readonly configPath?: string;
  readonly statePath?: string;
  readonly fetchFn?: typeof fetch;
  readonly env?: NodeJS.ProcessEnv;
  readonly stdout?: (line: string) => void;
}

export interface SyncStatusReport {
  readonly ok: true;
  readonly mode: "status";
  readonly configured: boolean;
  readonly configPath: string;
  readonly endpointUrl: string | null;
  readonly tenantId: string;
  readonly hasSyncToken: boolean;
  readonly hasReadToken: boolean;
  readonly autoClosePolicy: string;
  readonly cursor: string | null;
  readonly lastPushAt: string | null;
  readonly lastPullAt: string | null;
  readonly queuedMutations: number;
}

function parseDirection(positional: readonly string[], flags: Readonly<Record<string, string | boolean>>): SyncDirection {
  const candidate = (positional[0] ?? (flags.direction as string | undefined) ?? "both").trim().toLowerCase();
  if (candidate === "push" || candidate === "pull" || candidate === "both" || candidate === "status") {
    return candidate;
  }
  throw new Error(`Unknown sync subcommand: ${candidate} (expected push|pull|both|status)`);
}

function formatStatusText(status: SyncStatusReport): string {
  return [
    `plan-taskos cloud-sync status`,
    `  config     : ${status.configPath} (${status.configured ? "configured" : "not configured"})`,
    `  endpoint   : ${status.endpointUrl ?? "(none)"}`,
    `  tenant     : ${status.tenantId}`,
    `  tokens     : sync=${status.hasSyncToken ? "set" : "missing"} read=${status.hasReadToken ? "set" : "missing"}`,
    `  autoClose  : ${status.autoClosePolicy}`,
    `  cursor     : ${status.cursor ?? "(none)"}`,
    `  queue      : ${status.queuedMutations} pending mutation(s)`,
  ].join("\n");
}

function formatSyncResultText(result: SyncEngineResult): string {
  const lines = [
    `plan-taskos cloud-sync ${result.direction} (${result.dryRun ? "dry-run" : result.ok ? "ok" : "error"})`,
    `  endpoint   : ${result.endpointUrl} (tenant=${result.tenantId})`,
    `  autoClose  : ${result.autoClosePolicy}`,
  ];
  if (result.pushed) {
    lines.push(
      `  push       : tasks=${result.pushed.appliedTasks} workspaces=${result.pushed.appliedWorkspaces}` +
        (result.pushed.duplicate ? " (duplicate)" : "")
    );
  }
  if (result.pulled) {
    lines.push(
      `  pull       : tasks=${result.pulled.tasks.length} workspaces=${result.pulled.workspaces.length}` +
        ` nextCursor=${result.pulled.nextCursor ?? "(none)"}`
    );
  }
  if (result.flushedQueueCount > 0 || result.queuedRemaining > 0) {
    lines.push(`  queue      : flushed=${result.flushedQueueCount} remaining=${result.queuedRemaining}`);
  }
  if (result.errors.length > 0) {
    lines.push(`  errors     : ${result.errors.join("; ")}`);
  }
  return lines.join("\n");
}

export async function runSyncCommand(
  args: RunSyncCommandArgs = {}
): Promise<SyncStatusReport | SyncEngineResult> {
  const repoRoot = resolve(args.repoRoot ?? process.cwd());
  const flags = args.flags ?? {};
  const positional = args.positional ?? [];
  const json = args.json === true || flags.json === true;
  const writeOut = args.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));

  const configPath = (flags.config as string | undefined) ?? args.configPath;
  const statePath = (flags.state as string | undefined) ?? args.statePath ?? defaultSyncStatePath(repoRoot);
  const direction = parseDirection(positional, flags);

  if (direction === "status") {
    const config = loadTaskosConfig({ configPath, env: args.env });
    const state = loadSyncState(statePath);
    const report: SyncStatusReport = {
      ok: true,
      mode: "status",
      configured: Boolean(config.cloud?.url),
      configPath: config.configPath,
      endpointUrl: config.cloud?.url ?? null,
      tenantId: config.cloud?.tenantId ?? "default",
      hasSyncToken: Boolean(config.cloud?.syncToken),
      hasReadToken: Boolean(config.cloud?.readToken),
      autoClosePolicy: config.autoClosePolicy,
      cursor: state.cursor,
      lastPushAt: state.lastPushAt,
      lastPullAt: state.lastPullAt,
      queuedMutations: state.queue.length,
    };
    writeOut(json ? JSON.stringify(report, null, 2) : formatStatusText(report));
    return report;
  }

  const visFlag = flags.visibility as string | undefined;
  const visibility: TaskVisibility | undefined =
    visFlag === "public" || visFlag === "private" ? visFlag : undefined;
  const limitRaw = flags.limit ? Number(flags.limit) : undefined;

  const result = await runCloudSync({
    repoRoot,
    direction,
    dryRun: flags["dry-run"] === true,
    endpointUrl: flags.url as string | undefined,
    tenantId: flags.tenant as string | undefined,
    visibility,
    planId: flags.plan as string | undefined,
    since: flags.since as string | undefined,
    limit: Number.isFinite(limitRaw) ? limitRaw : undefined,
    configPath,
    statePath,
    fetchFn: args.fetchFn,
    env: args.env,
  });

  writeOut(json ? JSON.stringify(result, null, 2) : formatSyncResultText(result));
  if (!result.ok) {
    process.exitCode = 1;
  }
  return result;
}
