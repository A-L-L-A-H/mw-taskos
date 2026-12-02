/**
 * @moonwitness/plan-taskos — Cloud Sync Push/Pull Client & Engine
 */

import { randomUUID } from "node:crypto";
import { basename, resolve } from "node:path";
import { discoverPlans, loadPlanBundle } from "../core/loader.js";
import { sha256Hex } from "../core/redaction.js";
import type { LoadedPlanBundle } from "../core/types.js";
import { loadTaskosConfig } from "./config.js";
import {
  advancePullCursor,
  defaultSyncStatePath,
  enqueueSyncMutation,
  loadSyncState,
  markMutationsApplied,
} from "./queue.js";
import type {
  DryRunPlan,
  RemoteTaskView,
  RemoteWorkspaceView,
  SyncDirection,
  SyncEngineResult,
  SyncPullResponse,
  SyncPushPayload,
  SyncPushResponse,
  SyncTaskMutation,
  SyncWorkspaceMutation,
  TaskVisibility,
} from "./types.js";

export class CloudSyncHttpError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CloudSyncHttpError";
    this.status = status;
    this.retryable = status >= 500 || status === 429;
  }
}

export interface CloudSyncClientOptions {
  readonly endpointUrl: string;
  readonly syncToken?: string;
  readonly readToken?: string;
  readonly tenantId?: string;
  readonly fetchFn?: typeof fetch;
}

export class CloudSyncClient {
  readonly endpointUrl: string;
  readonly tenantId: string;
  private readonly syncToken?: string;
  private readonly readToken?: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: CloudSyncClientOptions) {
    this.endpointUrl = options.endpointUrl.trim().replace(/\/+$/, "");
    this.tenantId = options.tenantId?.trim() || "default";
    this.syncToken = options.syncToken?.trim() || undefined;
    this.readToken = options.readToken?.trim() || undefined;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private async requestJson<T>(
    path: string,
    init: RequestInit & { readonly authTier: "public" | "read" | "sync" }
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    if (init.body !== undefined) {
      headers.set("content-type", "application/json");
    }

    if (init.authTier === "sync") {
      if (!this.syncToken) {
        throw new Error("Missing SYNC_TOKEN for cloud sync operation");
      }
      headers.set("authorization", `Bearer ${this.syncToken}`);
    } else if (init.authTier === "read") {
      const token = this.readToken ?? this.syncToken;
      if (!token) {
        throw new Error("Missing READ_TOKEN or SYNC_TOKEN for private read operation");
      }
      headers.set("authorization", `Bearer ${token}`);
    }

    const url = `${this.endpointUrl}${path}`;
    const res = await this.fetchFn(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body,
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
    }

    if (!res.ok) {
      const errCode = typeof parsed.error === "string" ? parsed.error : `http_${res.status}`;
      throw new CloudSyncHttpError(`Cloud sync request failed (${res.status}): ${errCode}`, res.status);
    }

    return parsed as unknown as T;
  }

  async health(): Promise<{ ok: boolean; service: string; tenantId: string; timestamp: string }> {
    return this.requestJson("/health", { method: "GET", authTier: "public" });
  }

  async getPublicSnapshot(): Promise<{ ok: boolean; count: number; tasks: readonly RemoteTaskView[] }> {
    return this.requestJson("/public/snapshot", { method: "GET", authTier: "public" });
  }

  async getPublicTasks(): Promise<{ ok: boolean; count: number; tasks: readonly RemoteTaskView[] }> {
    return this.requestJson("/public/tasks", { method: "GET", authTier: "public" });
  }

  async getPrivateSnapshot(): Promise<{
    ok: boolean;
    tasks: readonly RemoteTaskView[];
    workspaces: readonly RemoteWorkspaceView[];
  }> {
    return this.requestJson("/v1/snapshot", { method: "GET", authTier: "read" });
  }

  async push(payload: SyncPushPayload, options: { dryRun?: boolean } = {}): Promise<SyncPushResponse> {
    if (options.dryRun) {
      return {
        ok: true,
        duplicate: false,
        mutationId: payload.mutationId,
        tenantId: this.tenantId,
        appliedAt: new Date().toISOString(),
        appliedTasks: (payload.tasks?.length ?? 0) + (payload.deletions?.length ?? 0),
        appliedWorkspaces: payload.workspaces?.length ?? 0,
        dryRun: true,
      };
    }

    return this.requestJson<SyncPushResponse>("/v1/sync/push", {
      method: "POST",
      authTier: "sync",
      body: JSON.stringify(payload),
    });
  }

  async pull(
    options: { since?: string | null; limit?: number; dryRun?: boolean } = {}
  ): Promise<SyncPullResponse> {
    if (options.dryRun) {
      return {
        ok: true,
        tenantId: this.tenantId,
        cursor: options.since ?? null,
        nextCursor: options.since ?? null,
        serverTime: new Date().toISOString(),
        hasMore: false,
        tasks: [],
        workspaces: [],
        dryRun: true,
      };
    }

    const params = new URLSearchParams();
    if (options.since) params.set("since", options.since);
    if (options.limit && options.limit > 0) params.set("limit", String(options.limit));
    const qs = params.toString();
    return this.requestJson<SyncPullResponse>(`/v1/sync/pull${qs ? `?${qs}` : ""}`, {
      method: "GET",
      authTier: "sync",
    });
  }
}

export async function collectLocalSyncData(
  repoRoot: string,
  options: {
    readonly planId?: string;
    readonly visibility?: TaskVisibility;
    readonly nowIso?: string;
  } = {}
): Promise<{
  readonly tasks: readonly SyncTaskMutation[];
  readonly workspaces: readonly SyncWorkspaceMutation[];
}> {
  const absRoot = resolve(repoRoot);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const visibility: TaskVisibility = options.visibility ?? "private";

  let bundles: readonly LoadedPlanBundle[] = [];
  if (options.planId) {
    const single = await loadPlanBundle(absRoot, options.planId);
    if (single) bundles = [single];
  } else {
    bundles = await discoverPlans(absRoot);
  }

  const tasks: SyncTaskMutation[] = [];
  for (const bundle of bundles) {
    for (const wave of bundle.waves) {
      for (const task of wave.tasks) {
        tasks.push({
          urn: task.urn,
          source: "taskos",
          visibility,
          updatedAt: nowIso,
          payload: {
            planId: bundle.manifest.plan_id,
            planTitle: bundle.manifest.title,
            waveId: wave.wave_id,
            code: task.code,
            title: task.title,
            status: task.lifecycle.status,
            deliveryStage: task.lifecycle.delivery_stage,
            riskTier: task.lifecycle.risk_tier ?? null,
            dependsOn: task.graph.depends_on,
            ownerFiles: task.governance.owner_files,
          },
        });
      }
    }
  }

  const fingerprint = sha256Hex(absRoot).slice(0, 16);
  const workspaces: SyncWorkspaceMutation[] = [
    {
      fingerprint,
      updatedAt: nowIso,
      payload: {
        name: basename(absRoot),
        planIds: bundles.map((b) => b.manifest.plan_id),
        taskCount: tasks.length,
      },
    },
  ];

  return { tasks, workspaces };
}

function isRetryableTransportError(err: unknown): boolean {
  if (err instanceof CloudSyncHttpError) {
    return err.retryable;
  }
  return err instanceof Error && !err.message.includes("Missing SYNC_TOKEN");
}

export interface RunCloudSyncOptions {
  readonly repoRoot: string;
  readonly direction?: SyncDirection;
  readonly dryRun?: boolean;
  readonly endpointUrl?: string;
  readonly tenantId?: string;
  readonly syncToken?: string;
  readonly readToken?: string;
  readonly visibility?: TaskVisibility;
  readonly planId?: string;
  readonly since?: string;
  readonly limit?: number;
  readonly actor?: string;
  readonly configPath?: string;
  readonly statePath?: string;
  readonly fetchFn?: typeof fetch;
  readonly env?: NodeJS.ProcessEnv;
}

export async function runCloudSync(options: RunCloudSyncOptions): Promise<SyncEngineResult> {
  const direction = options.direction ?? "both";
  const dryRun = options.dryRun === true;
  const config = loadTaskosConfig({
    configPath: options.configPath,
    env: options.env,
  });

  const endpointUrl = options.endpointUrl?.trim() || config.cloud?.url;
  if (!endpointUrl) {
    throw new Error(
      `Cloud endpoint not configured. Add "cloud.url" to ${config.configPath} or pass --url <endpoint>.`
    );
  }

  const tenantId = options.tenantId?.trim() || config.cloud?.tenantId || "default";
  const syncToken = options.syncToken?.trim() || config.cloud?.syncToken;
  const readToken = options.readToken?.trim() || config.cloud?.readToken;
  const visibility = options.visibility ?? config.cloud?.defaultVisibility ?? "private";
  const statePath = options.statePath ?? defaultSyncStatePath(options.repoRoot);
  const state = loadSyncState(statePath);

  const client = new CloudSyncClient({
    endpointUrl,
    syncToken,
    readToken,
    tenantId,
    fetchFn: options.fetchFn,
  });

  const shouldPush = direction === "push" || direction === "both";
  const shouldPull = direction === "pull" || direction === "both";

  const localData = shouldPush
    ? await collectLocalSyncData(options.repoRoot, {
        planId: options.planId,
        visibility,
      })
    : { tasks: [], workspaces: [] };

  const pendingPushPayload: SyncPushPayload | null = shouldPush
    ? {
        mutationId: `mut_${randomUUID()}`,
        actor: options.actor ?? "plan-taskos-cli",
        tasks: localData.tasks,
        workspaces: localData.workspaces,
      }
    : null;

  if (dryRun) {
    const dryRunPlan: DryRunPlan = {
      direction,
      endpointUrl: client.endpointUrl,
      tenantId,
      currentCursor: state.cursor,
      queuedMutationsCount: state.queue.length,
      pendingPushPayload,
      plannedPullSince: shouldPull ? (options.since ?? state.cursor) : null,
    };
    return {
      ok: true,
      dryRun: true,
      direction,
      endpointUrl: client.endpointUrl,
      tenantId,
      autoClosePolicy: config.autoClosePolicy,
      flushedQueueCount: 0,
      queuedRemaining: state.queue.length,
      pushed: pendingPushPayload ? await client.push(pendingPushPayload, { dryRun: true }) : undefined,
      pulled: shouldPull
        ? await client.pull({ since: options.since ?? state.cursor, limit: options.limit, dryRun: true })
        : undefined,
      dryRunPlan,
      errors: [],
    };
  }

  const errors: string[] = [];
  let flushedQueueCount = 0;
  let pushed: SyncPushResponse | undefined;
  let pulled: SyncPullResponse | undefined;

  if (shouldPush) {
    const appliedIds: string[] = [];
    for (const queued of state.queue) {
      try {
        await client.push(queued.payload);
        appliedIds.push(queued.mutationId);
        flushedQueueCount++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`queue_flush(${queued.mutationId}): ${msg}`);
        if (isRetryableTransportError(err)) {
          enqueueSyncMutation(statePath, queued.payload, { error: msg });
        }
        break;
      }
    }
    if (appliedIds.length > 0) {
      markMutationsApplied(statePath, appliedIds);
    }

    if (pendingPushPayload && errors.length === 0) {
      try {
        pushed = await client.push(pendingPushPayload);
        markMutationsApplied(statePath, [pendingPushPayload.mutationId]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`push: ${msg}`);
        if (isRetryableTransportError(err)) {
          enqueueSyncMutation(statePath, pendingPushPayload, { error: msg });
        }
      }
    } else if (pendingPushPayload && errors.length > 0) {
      enqueueSyncMutation(statePath, pendingPushPayload, { error: errors[0] });
    }
  }

  if (shouldPull) {
    const effectiveSince = options.since ?? loadSyncState(statePath).cursor;
    try {
      pulled = await client.pull({
        since: effectiveSince,
        limit: options.limit,
      });
      advancePullCursor(statePath, pulled.nextCursor);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`pull: ${msg}`);
    }
  }

  const finalState = loadSyncState(statePath);
  return {
    ok: errors.length === 0,
    dryRun: false,
    direction,
    endpointUrl: client.endpointUrl,
    tenantId,
    autoClosePolicy: config.autoClosePolicy,
    flushedQueueCount,
    queuedRemaining: finalState.queue.length,
    pushed,
    pulled,
    errors,
  };
}
