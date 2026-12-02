/**
 * @moonwitness/plan-taskos — Built-in Native Federated Sync Scheduler
 *
 * Runs inside the TaskOS daemon (`plan-taskos serve` / `plan-taskos service`)
 * to periodically scan configured federated workspaces, poll assigned open
 * issues across all authenticated `gh` accounts, and push deltas to the
 * configured Cloudflare D1 Worker (`bukugambarlangit-worker`).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  GhCliTransport,
  InMemoryPollCursorStore,
  IssuePoller,
  type GhCliIssueTransportLike,
  type MergedGitHubIssue,
  type PollCursorStore,
} from "../adapters/github/index.js";
import {
  defaultConfigPath,
  loadOrScanRegistry,
  readWorkspaceConfig,
  saveRegistry,
  scanOsWorkspaces,
  type WorkspaceRegistry,
} from "../server/workspace-registry.js";
import { CloudSyncClient, collectLocalSyncData } from "./client.js";
import { loadTaskosConfig } from "./config.js";
import type {
  SyncPushPayload,
  SyncPushResponse,
  SyncTaskMutation,
  SyncWorkspaceMutation,
  TaskVisibility,
} from "./types.js";

export const DEFAULT_SYNC_SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 50;

export interface CachedGitHubIssues {
  readonly polledAt: string | null;
  readonly accountsPolled: readonly string[];
  readonly issues: readonly MergedGitHubIssue[];
}

export function githubIssuesCachePath(configPath = defaultConfigPath()): string {
  return join(dirname(configPath), "github-issues-cache.json");
}

export function readCachedGitHubIssues(configPath = defaultConfigPath()): CachedGitHubIssues {
  const path = githubIssuesCachePath(configPath);
  if (!existsSync(path)) {
    return { polledAt: null, accountsPolled: [], issues: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<CachedGitHubIssues>;
    return {
      polledAt: typeof parsed.polledAt === "string" ? parsed.polledAt : null,
      accountsPolled: Array.isArray(parsed.accountsPolled)
        ? parsed.accountsPolled.filter((a): a is string => typeof a === "string")
        : [],
      issues: Array.isArray(parsed.issues) ? (parsed.issues as MergedGitHubIssue[]) : [],
    };
  } catch {
    return { polledAt: null, accountsPolled: [], issues: [] };
  }
}

function writeCachedGitHubIssues(
  nextIssues: readonly MergedGitHubIssue[],
  accountsPolled: readonly string[],
  polledAt: string,
  configPath: string,
  isIncremental: boolean
): void {
  const path = githubIssuesCachePath(configPath);
  const existing = readCachedGitHubIssues(configPath);
  const mergedByUrn = new Map<string, MergedGitHubIssue>();
  if (isIncremental) {
    for (const item of existing.issues) {
      mergedByUrn.set(item.urn, item);
    }
  }
  for (const item of nextIssues) {
    mergedByUrn.set(item.urn, item);
  }
  const mergedAccounts = [...new Set([...existing.accountsPolled, ...accountsPolled])];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ polledAt, accountsPolled: mergedAccounts, issues: [...mergedByUrn.values()] }, null, 2)}\n`,
    "utf8"
  );
}

export interface CloudSyncClientLike {
  push(payload: SyncPushPayload, options?: { dryRun?: boolean }): Promise<SyncPushResponse>;
}

export interface TaskosSyncSchedulerStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly intervalMs: number;
  readonly runs: number;
  readonly lastRunAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastError: string | null;
  readonly lastSyncedTasks: number;
  readonly lastSyncedWorkspaces: number;
  readonly lastPolledIssues: number;
  readonly nextRunAt: string | null;
}

export interface TaskosSyncSchedulerTickResult {
  readonly ok: boolean;
  readonly skipped?: boolean;
  readonly ranAt: string;
  readonly syncedTasks: number;
  readonly syncedWorkspaces: number;
  readonly polledIssues: number;
  readonly error: string | null;
  readonly status: TaskosSyncSchedulerStatus;
}

export interface TaskosSyncSchedulerOptions {
  readonly enabled?: boolean;
  readonly intervalMs?: number;
  readonly batchSize?: number;
  readonly configPath?: string;
  readonly registryPath?: string;
  readonly visibility?: TaskVisibility;
  readonly runImmediately?: boolean;
  readonly transport?: GhCliIssueTransportLike;
  readonly cursorStore?: PollCursorStore;
  readonly client?: CloudSyncClientLike;
  readonly scanFn?: () => Promise<WorkspaceRegistry> | WorkspaceRegistry;
  readonly collectFn?: (
    repoRoot: string,
    options: { visibility: TaskVisibility; nowIso: string }
  ) => Promise<{
    readonly tasks: readonly SyncTaskMutation[];
    readonly workspaces: readonly SyncWorkspaceMutation[];
  }>;
  readonly nowFn?: () => Date;
  readonly onTick?: (result: TaskosSyncSchedulerTickResult) => Promise<void> | void;
}

function sha16(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export class TaskosSyncScheduler {
  readonly #enabled: boolean;
  readonly #intervalMs: number;
  readonly #batchSize: number;
  readonly #configPath: string;
  readonly #registryPath?: string;
  readonly #visibilityOverride?: TaskVisibility;
  readonly #runImmediately: boolean;
  readonly #cursorStore: PollCursorStore;
  readonly #transportOverride?: GhCliIssueTransportLike;
  readonly #clientOverride?: CloudSyncClientLike;
  readonly #scanFnOverride?: TaskosSyncSchedulerOptions["scanFn"];
  readonly #collectFn: NonNullable<TaskosSyncSchedulerOptions["collectFn"]>;
  readonly #nowFn: () => Date;
  readonly #onTick?: TaskosSyncSchedulerOptions["onTick"];

  #timer: ReturnType<typeof setInterval> | null = null;
  #isRunning = false;
  #runs = 0;
  #lastRunAt: string | null = null;
  #lastSuccessAt: string | null = null;
  #lastError: string | null = null;
  #lastSyncedTasks = 0;
  #lastSyncedWorkspaces = 0;
  #lastPolledIssues = 0;
  #nextRunAt: string | null = null;

  constructor(options: TaskosSyncSchedulerOptions = {}) {
    this.#enabled = options.enabled ?? true;
    const rawInterval = options.intervalMs ?? DEFAULT_SYNC_SCHEDULER_INTERVAL_MS;
    this.#intervalMs = Number.isFinite(rawInterval) && rawInterval > 0 ? Math.floor(rawInterval) : DEFAULT_SYNC_SCHEDULER_INTERVAL_MS;
    const rawBatch = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.#batchSize = Number.isFinite(rawBatch) && rawBatch > 0 ? Math.floor(rawBatch) : DEFAULT_BATCH_SIZE;
    this.#configPath = options.configPath ?? defaultConfigPath();
    this.#registryPath = options.registryPath;
    this.#visibilityOverride = options.visibility;
    this.#runImmediately = options.runImmediately === true;
    this.#cursorStore = options.cursorStore ?? new InMemoryPollCursorStore();
    this.#transportOverride = options.transport;
    this.#clientOverride = options.client;
    this.#scanFnOverride = options.scanFn;
    this.#collectFn =
      options.collectFn ??
      ((repoRoot, opts) => collectLocalSyncData(repoRoot, { visibility: opts.visibility, nowIso: opts.nowIso }));
    this.#nowFn = options.nowFn ?? (() => new Date());
    this.#onTick = options.onTick;
  }

  getStatus(): TaskosSyncSchedulerStatus {
    return {
      enabled: this.#enabled,
      running: this.#isRunning,
      intervalMs: this.#intervalMs,
      runs: this.#runs,
      lastRunAt: this.#lastRunAt,
      lastSuccessAt: this.#lastSuccessAt,
      lastError: this.#lastError,
      lastSyncedTasks: this.#lastSyncedTasks,
      lastSyncedWorkspaces: this.#lastSyncedWorkspaces,
      lastPolledIssues: this.#lastPolledIssues,
      nextRunAt: this.#nextRunAt,
    };
  }

  start(): void {
    if (!this.#enabled || this.#timer !== null) {
      return;
    }

    const nowMs = this.#nowFn().getTime();
    this.#nextRunAt = new Date(nowMs + this.#intervalMs).toISOString();

    this.#timer = setInterval(() => {
      this.#nextRunAt = new Date(this.#nowFn().getTime() + this.#intervalMs).toISOString();
      void this.runOnce().catch(() => {
        // Never allow background sync errors to crash the host daemon.
      });
    }, this.#intervalMs);
    this.#timer.unref();

    if (this.#runImmediately) {
      void this.runOnce().catch(() => {
        // Errors are recorded in status.lastError.
      });
    }
  }

  stop(): void {
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    this.#nextRunAt = null;
  }

  async runOnce(): Promise<TaskosSyncSchedulerTickResult> {
    const ranAt = this.#nowFn().toISOString();

    if (!this.#enabled) {
      return {
        ok: false,
        skipped: true,
        ranAt,
        syncedTasks: 0,
        syncedWorkspaces: 0,
        polledIssues: 0,
        error: "Scheduler is disabled",
        status: this.getStatus(),
      };
    }

    if (this.#isRunning) {
      return {
        ok: false,
        skipped: true,
        ranAt,
        syncedTasks: 0,
        syncedWorkspaces: 0,
        polledIssues: 0,
        error: "Sync cycle already in progress",
        status: this.getStatus(),
      };
    }

    this.#isRunning = true;
    this.#runs += 1;
    this.#lastRunAt = ranAt;

    try {
      const taskosCfg = loadTaskosConfig({ configPath: this.#configPath });
      const visibility: TaskVisibility =
        this.#visibilityOverride ?? taskosCfg.cloud?.defaultVisibility ?? "private";

      const client = this.#resolveClient(taskosCfg.cloud);
      if (!client) {
        throw new Error("Cloud sync is not configured (missing cloud.url or syncToken)");
      }

      // 1. Federated workspace registry scan
      const registry = await this.#runRegistryScan();

      // 2. Multi-account GitHub issue poll (tokens live only in memory per cycle)
      const hadExistingCursors = Object.keys(this.#cursorStore.getAllCursors()).length > 0;
      const transport = this.#transportOverride ?? new GhCliTransport();
      const poller = new IssuePoller({
        transport,
        cursorStore: this.#cursorStore,
        autoClosePolicy: "report-only",
      });
      const pollResult = await poller.poll();
      const polledIssues = pollResult.issues.length;
      if (pollResult.accountsPolled.length > 0 || polledIssues > 0) {
        writeCachedGitHubIssues(
          pollResult.issues,
          pollResult.accountsPolled,
          ranAt,
          this.#configPath,
          hadExistingCursors
        );
      }

      // 3. Merge local plan-hub tasks + polled GitHub issues & workspaces
      const taskMap = new Map<string, SyncTaskMutation>();
      const workspaceMap = new Map<string, SyncWorkspaceMutation>();

      for (const entry of registry.entries) {
        const fp = sha16(entry.path);
        workspaceMap.set(fp, {
          fingerprint: fp,
          updatedAt: ranAt,
          payload: {
            name: entry.name,
            kind: entry.kind,
            planIds: entry.planIds,
            gitRepoCount: entry.gitRepoCount,
            githubAccounts: entry.githubAccounts ?? [],
          },
        });

        if (entry.planIds.length > 0) {
          try {
            const local = await this.#collectFn(entry.path, { visibility, nowIso: ranAt });
            for (const task of local.tasks) {
              taskMap.set(task.urn, task);
            }
          } catch {
            // Isolate unreadable workspaces so remaining workspaces still sync.
          }
        }
      }

      for (const ghTask of pollResult.tasks) {
        taskMap.set(ghTask.urn, {
          urn: ghTask.urn,
          source: "github",
          visibility,
          updatedAt: ranAt,
          payload: ghTask,
        });
      }

      const tasks = [...taskMap.values()];
      const workspaces = [...workspaceMap.values()];

      let appliedTasks = 0;
      let appliedWorkspaces = 0;

      for (let i = 0; i < Math.max(tasks.length, workspaces.length); i += this.#batchSize) {
        const taskSlice = tasks.slice(i, i + this.#batchSize);
        const wsSlice = workspaces.slice(i, i + this.#batchSize);
        if (taskSlice.length === 0 && wsSlice.length === 0) break;

        const pushRes = await client.push({
          mutationId: `sched-${sha16(`${ranAt}:${i}:${taskSlice.length}:${wsSlice.length}`)}`,
          actor: "taskos-sync-scheduler",
          tasks: taskSlice,
          workspaces: wsSlice,
        });
        appliedTasks += pushRes.appliedTasks;
        appliedWorkspaces += pushRes.appliedWorkspaces;
      }

      const partialPollError =
        pollResult.errors.length > 0
          ? `GitHub poll partial error(s): ${pollResult.errors.map((e) => `${e.account}: ${e.error}`).join("; ")}`
          : null;

      this.#lastSuccessAt = ranAt;
      this.#lastError = partialPollError;
      this.#lastSyncedTasks = appliedTasks;
      this.#lastSyncedWorkspaces = appliedWorkspaces;
      this.#lastPolledIssues = polledIssues;
      this.#isRunning = false;

      const result: TaskosSyncSchedulerTickResult = {
        ok: true,
        ranAt,
        syncedTasks: appliedTasks,
        syncedWorkspaces: appliedWorkspaces,
        polledIssues,
        error: partialPollError,
        status: this.getStatus(),
      };
      await this.#onTick?.(result);
      return result;
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      this.#lastError = msg;
      this.#isRunning = false;
      const result: TaskosSyncSchedulerTickResult = {
        ok: false,
        ranAt,
        syncedTasks: 0,
        syncedWorkspaces: 0,
        polledIssues: 0,
        error: msg,
        status: this.getStatus(),
      };
      await this.#onTick?.(result);
      return result;
    } finally {
      this.#isRunning = false;
    }
  }

  #resolveClient(cloud: ReturnType<typeof loadTaskosConfig>["cloud"]): CloudSyncClientLike | null {
    if (this.#clientOverride) {
      return this.#clientOverride;
    }
    if (!cloud?.url || !cloud.syncToken) {
      return null;
    }
    return new CloudSyncClient({
      endpointUrl: cloud.url,
      tenantId: cloud.tenantId,
      syncToken: cloud.syncToken,
      readToken: cloud.readToken,
    });
  }

  async #runRegistryScan(): Promise<WorkspaceRegistry> {
    if (this.#scanFnOverride) {
      return await this.#scanFnOverride();
    }
    const discoveryCfg = readWorkspaceConfig(this.#configPath);
    if (discoveryCfg.scanRoots.length > 0) {
      const scanned = scanOsWorkspaces({
        scanRoots: discoveryCfg.scanRoots,
        maxDepth: discoveryCfg.maxDepth,
        maxDirs: discoveryCfg.maxDirs,
        scanTimeoutMs: discoveryCfg.scanTimeoutMs,
        excludeRoots: discoveryCfg.excludeRoots,
      });
      saveRegistry(scanned, this.#registryPath);
      return scanned;
    }
    return loadOrScanRegistry({ registryPath: this.#registryPath });
  }
}
