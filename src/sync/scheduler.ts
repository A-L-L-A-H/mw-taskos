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
  applyEscalationResolutionsToBrain,
  fetchProjectBoardSnapshot,
  postProjectTelemetry,
  type EscalationResolutionRecord,
  type TelemetryIngestEventPayload,
} from "../adapters/orm-http.adapter.js";
import type { BrainStorageDriver } from "../brain/storage.js";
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

export interface OrmBridgeSyncStatus {
  readonly enabled: boolean;
  readonly projectCode: string | null;
  readonly lastRunAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastError: string | null;
  readonly lastPushedTelemetry: number;
  readonly lastAppliedEscalations: number;
}

export interface OrmBridgeTickResult {
  readonly ok: boolean;
  readonly pushedTelemetry: number;
  readonly appliedEscalations: number;
  readonly error: string | null;
}

export interface OrmTelemetryBridgeOptions {
  readonly enabled?: boolean;
  readonly baseUrl?: string;
  readonly planId?: string;
  readonly projectCode?: string;
  readonly store?: BrainStorageDriver;
  readonly collectTelemetryEvents?: () =>
    | Promise<readonly TelemetryIngestEventPayload[]>
    | readonly TelemetryIngestEventPayload[];
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetchFn?: typeof fetch;
  readonly knownSecrets?: readonly string[];
  readonly onEscalationsApplied?: (
    resolutions: readonly EscalationResolutionRecord[]
  ) => Promise<void> | void;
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
  readonly ormBridge?: OrmBridgeSyncStatus;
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
  readonly ormBridge?: OrmBridgeTickResult;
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
  readonly ormBridge?: OrmTelemetryBridgeOptions;
}

interface RawOrmConfigSection {
  readonly enabled?: boolean;
  readonly url?: string;
  readonly baseUrl?: string;
  readonly planId?: string;
  readonly projectCode?: string;
  readonly token?: string;
  readonly tokenEnv?: string;
}

interface ResolvedOrmBridgeConfig {
  readonly baseUrl: string;
  readonly projectCode: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetchFn?: typeof fetch;
  readonly store?: BrainStorageDriver;
  readonly collectTelemetryEvents?: OrmTelemetryBridgeOptions["collectTelemetryEvents"];
  readonly knownSecrets?: readonly string[];
  readonly onEscalationsApplied?: OrmTelemetryBridgeOptions["onEscalationsApplied"];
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
  readonly #ormBridgeOverride?: OrmTelemetryBridgeOptions;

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
  #ormBridgeStatus?: OrmBridgeSyncStatus;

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
    this.#ormBridgeOverride = options.ormBridge;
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
      ...(this.#ormBridgeStatus ? { ormBridge: this.#ormBridgeStatus } : {}),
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
      const ormCfg = this.#resolveOrmBridgeConfig(taskosCfg.cloud);
      if (!client && !ormCfg) {
        throw new Error("Cloud sync is not configured (missing cloud.url or syncToken)");
      }

      let polledIssues = 0;
      let appliedTasks = 0;
      let appliedWorkspaces = 0;
      let partialPollError: string | null = null;

      if (client) {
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
        polledIssues = pollResult.issues.length;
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

        partialPollError =
          pollResult.errors.length > 0
            ? `GitHub poll partial error(s): ${pollResult.errors.map((e) => `${e.account}: ${e.error}`).join("; ")}`
            : null;
      }

      // 4. Optional ORM telemetry push & HITL escalation polling (non-blocking)
      const ormBridgeResult = ormCfg ? await this.#runOrmBridgeTick(ormCfg, ranAt) : undefined;

      const tickOk = client ? true : (ormBridgeResult?.ok ?? true);
      const tickError = client
        ? partialPollError
        : (ormBridgeResult?.error ?? partialPollError);

      if (tickOk) {
        this.#lastSuccessAt = ranAt;
      }
      this.#lastError = tickError;
      this.#lastSyncedTasks = appliedTasks;
      this.#lastSyncedWorkspaces = appliedWorkspaces;
      this.#lastPolledIssues = polledIssues;
      this.#isRunning = false;

      const result: TaskosSyncSchedulerTickResult = {
        ok: tickOk,
        ranAt,
        syncedTasks: appliedTasks,
        syncedWorkspaces: appliedWorkspaces,
        polledIssues,
        error: tickError,
        status: this.getStatus(),
        ...(ormBridgeResult ? { ormBridge: ormBridgeResult } : {}),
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

  #readRawOrmConfig(): RawOrmConfigSection | null {
    if (!existsSync(this.#configPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(readFileSync(this.#configPath, "utf8")) as { orm?: RawOrmConfigSection };
      if (!parsed || typeof parsed !== "object" || !parsed.orm || typeof parsed.orm !== "object") {
        return null;
      }
      return parsed.orm;
    } catch {
      return null;
    }
  }

  #resolveOrmBridgeConfig(
    cloud: ReturnType<typeof loadTaskosConfig>["cloud"]
  ): ResolvedOrmBridgeConfig | null {
    const override = this.#ormBridgeOverride;
    if (override?.enabled === false) {
      return null;
    }

    const rawOrm = this.#readRawOrmConfig();
    const isOptedIn = Boolean(override) || rawOrm?.enabled === true;
    if (!isOptedIn) {
      return null;
    }

    const nonEmpty = (val: string | undefined): string | undefined => {
      const trimmed = val?.trim();
      return trimmed && trimmed.length > 0 ? trimmed : undefined;
    };

    const projectCode =
      nonEmpty(override?.projectCode) ??
      nonEmpty(override?.planId) ??
      nonEmpty(rawOrm?.projectCode) ??
      nonEmpty(rawOrm?.planId) ??
      "";
    const baseUrl =
      nonEmpty(override?.baseUrl) ??
      nonEmpty(rawOrm?.baseUrl) ??
      nonEmpty(rawOrm?.url) ??
      nonEmpty(cloud?.url) ??
      "";

    if (!projectCode || !baseUrl) {
      return null;
    }

    const tokenEnvName = nonEmpty(rawOrm?.tokenEnv);
    const configToken =
      (tokenEnvName ? nonEmpty(process.env[tokenEnvName]) : undefined) ?? nonEmpty(rawOrm?.token);
    const headers =
      override?.headers ?? (configToken ? { authorization: `Bearer ${configToken}` } : undefined);

    return {
      baseUrl,
      projectCode,
      headers,
      fetchFn: override?.fetchFn,
      store: override?.store,
      collectTelemetryEvents: override?.collectTelemetryEvents,
      knownSecrets: override?.knownSecrets,
      onEscalationsApplied: override?.onEscalationsApplied,
    };
  }

  async #runOrmBridgeTick(
    ormCfg: ResolvedOrmBridgeConfig,
    ranAt: string
  ): Promise<OrmBridgeTickResult> {
    let pushedTelemetry = 0;
    let appliedEscalations = 0;
    const errors: string[] = [];

    if (ormCfg.collectTelemetryEvents) {
      try {
        const events = await ormCfg.collectTelemetryEvents();
        if (events.length > 0) {
          const res = await postProjectTelemetry(ormCfg.projectCode, events, {
            baseUrl: ormCfg.baseUrl,
            headers: ormCfg.headers,
            fetchFn: ormCfg.fetchFn,
            knownSecrets: ormCfg.knownSecrets,
          });
          if (res.ok) {
            pushedTelemetry = events.length;
          } else {
            errors.push(`ORM telemetry POST failed with HTTP ${res.status}`);
          }
        }
      } catch (err) {
        errors.push((err as Error)?.message ?? String(err));
      }
    }

    try {
      const board = await fetchProjectBoardSnapshot(ormCfg.projectCode, {
        baseUrl: ormCfg.baseUrl,
        headers: ormCfg.headers,
        fetchFn: ormCfg.fetchFn,
      });
      if (board && board.escalations.length > 0 && ormCfg.store) {
        const applied = applyEscalationResolutionsToBrain(
          ormCfg.store,
          ormCfg.projectCode,
          board.escalations
        );
        appliedEscalations = applied.applied;
        if (applied.applied > 0 && ormCfg.onEscalationsApplied) {
          await ormCfg.onEscalationsApplied(applied.resolutions);
        }
      }
    } catch (err) {
      errors.push((err as Error)?.message ?? String(err));
    }

    const ormError = errors.length > 0 ? errors.join("; ") : null;
    this.#ormBridgeStatus = {
      enabled: true,
      projectCode: ormCfg.projectCode,
      lastRunAt: ranAt,
      lastSuccessAt: ormError ? this.#ormBridgeStatus?.lastSuccessAt ?? null : ranAt,
      lastError: ormError,
      lastPushedTelemetry: pushedTelemetry,
      lastAppliedEscalations: appliedEscalations,
    };

    return {
      ok: ormError === null,
      pushedTelemetry,
      appliedEscalations,
      error: ormError,
    };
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
