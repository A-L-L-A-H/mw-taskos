/**
 * Guarded Self-Healing Daemon Watchdog (`PROP-03`).
 *
 * Idempotently reaps expired SQLite leases and consolidates idle episodic
 * memory without ever mutating Git working trees or forcing task completions.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { runNonRemSleepConsolidation } from "../brain/em-consolidation.js";
import { loadWorkspacePolicy, type WorkspacePolicy } from "../core/policy.js";
import { ensureLeaseSoftReapColumns, reapExpiredLeases } from "../runner/lease-manager.js";
import {
  emitLifecycleEvent,
  nullTelemetrySink,
  type PlanTelemetrySink,
} from "../adapters/telemetry.adapter.js";
import { dispatchMeshPush, type MeshPushEvent } from "../mesh/push-dispatcher.js";
import { monitorSwarmStalls } from "../swarm/message-manager.js";
import {
  ensureSwarmMemberProcessColumns,
  getLocalHostId,
  probeLocalPidAlive,
} from "../swarm/runtime-spawner.js";

export interface WatchdogTickResult {
  readonly ok: boolean;
  readonly ranAt: string;
  readonly reapedLeases: number;
  readonly activeEpisodesBeforeSleep: number;
  readonly sleepRan: boolean;
  readonly decayedEpisodes: number;
  readonly sleepGrace: boolean;
  readonly crashedMembers: readonly string[];
  readonly stalledMembers: readonly string[];
  readonly stallNotifiedSeqs: readonly number[];
  readonly error: string | null;
}

export interface WatchdogTickOptions {
  readonly lastTickMs?: number;
  readonly intervalMs?: number;
  readonly telemetrySink?: PlanTelemetrySink;
  readonly dispatchPush?: (event: MeshPushEvent) => Promise<unknown> | void;
  readonly probePidAlive?: (
    pid: number,
    expectedStartTime?: string,
    expectedHostId?: string,
  ) => boolean;
  readonly localHostId?: string;
  readonly meshDbPath?: string;
  readonly skipMeshPush?: boolean;
  readonly onPostTick?: (result: WatchdogTickResult) => Promise<void> | void;
}

export interface WatchdogStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly totalTicks: number;
  readonly totalLeasesReaped: number;
  readonly totalSleepRuns: number;
  readonly lastRunAt: string | null;
  readonly lastError: string | null;
  readonly policy: WorkspacePolicy;
}

export interface WatchdogHandle {
  readonly getStatus: () => WatchdogStatus;
  readonly runOnce: (nowIso?: string) => Promise<WatchdogTickResult>;
  readonly stop: () => void;
}

interface SwarmMemberPidRow {
  readonly name: string;
  readonly swarm_id: string;
  readonly task_code: string;
  readonly task_urn: string;
  readonly pid: number;
  readonly process_start_time?: string | null;
  readonly host_id?: string | null;
  readonly state: string;
}

function probeDeadSwarmMembers(
  store: BrainStorageDriver,
  nowIso: string,
  options: WatchdogTickOptions,
): { crashedMembers: string[]; reapedCrashLeases: number } {
  const crashedMembers: string[] = [];
  let reapedCrashLeases = 0;

  ensureSwarmMemberProcessColumns(store);
  let rows: SwarmMemberPidRow[] = [];
  try {
    rows = store.all(
      `SELECT name, swarm_id, task_code, task_urn, pid, process_start_time, host_id, state
       FROM swarm_members
       WHERE state IN ('working', 'waiting') AND pid IS NOT NULL;`,
    ) as SwarmMemberPidRow[];
  } catch {
    return { crashedMembers, reapedCrashLeases };
  }

  const localHostId = options.localHostId ?? getLocalHostId();
  const probe = options.probePidAlive ?? probeLocalPidAlive;
  const telemetry = options.telemetrySink ?? nullTelemetrySink;
  const push =
    options.dispatchPush ??
    ((ev: MeshPushEvent) => dispatchMeshPush(ev, { meshDbPath: options.meshDbPath }));

  for (const row of rows) {
    const rowHost = (row.host_id ?? "").trim();
    // Skip remote SSH/WSL/devcontainer host_ids — never falsely kill remote workers.
    if (rowHost && rowHost !== localHostId) continue;

    const alive = probe(row.pid, row.process_start_time || undefined, rowHost || undefined);
    if (alive) continue;

    crashedMembers.push(row.name);
    store.run(
      "UPDATE swarm_members SET state = 'errored', crash_reason = 'process_dead' WHERE name = ?;",
      row.name,
    );

    try {
      ensureLeaseSoftReapColumns(store);
      const res = store.run(
        `UPDATE leases
         SET released = 2, reaped_at = ?, reap_reason = 'process_dead'
         WHERE released = 0
           AND ((? != '' AND task_urn = ?) OR session_id = ? OR agent_runtime = ?);`,
        nowIso,
        row.task_urn ?? "",
        row.task_urn ?? "",
        row.name,
        row.name,
      );
      reapedCrashLeases += Number(res.changes ?? 0);
    } catch {
      // Leases table may be absent in minimal test stores.
    }

    emitLifecycleEvent(telemetry, "agent.crashed", row.swarm_id || "default", {
      taskCode: row.task_code || undefined,
      reason: `process_dead (pid=${row.pid})`,
      timestamp: nowIso,
      attributes: { member: row.name, pid: row.pid, hostId: localHostId },
    });

    if (!options.skipMeshPush) {
      try {
        void Promise.resolve(
          push({
            kind: "agent_crashed",
            targets: ["coordinator", row.name],
            payload: {
              swarmId: row.swarm_id || "default",
              member: row.name,
              pid: row.pid,
              taskCode: row.task_code || "",
              reason: "process_dead",
              detectedAt: nowIso,
            },
          }),
        ).catch(() => {});
      } catch {
        // Non-blocking push notification.
      }
    }
  }

  return { crashedMembers, reapedCrashLeases };
}

export async function runWatchdogTick(
  store: BrainStorageDriver,
  repoRoot: string,
  policy: WorkspacePolicy,
  nowIso = new Date().toISOString(),
  options: WatchdogTickOptions = {},
): Promise<WatchdogTickResult> {
  try {
    const nowMs = Date.parse(nowIso);
    const intervalMs = Math.max(10_000, options.intervalMs ?? policy.autoReapIntervalSec * 1000);

    // Sleep/Hibernate Guard: if wall-clock jumped > 3x interval, skip destructive actions for 1 grace cycle.
    if (
      typeof options.lastTickMs === "number" &&
      !Number.isNaN(nowMs) &&
      nowMs - options.lastTickMs > intervalMs * 3
    ) {
      return {
        ok: true,
        ranAt: nowIso,
        reapedLeases: 0,
        activeEpisodesBeforeSleep: 0,
        sleepRan: false,
        decayedEpisodes: 0,
        sleepGrace: true,
        crashedMembers: [],
        stalledMembers: [],
        stallNotifiedSeqs: [],
        error: null,
      };
    }

    const expiredReaped = policy.autoReapEnabled ? await reapExpiredLeases(store, nowIso) : 0;
    const { crashedMembers, reapedCrashLeases } = probeDeadSwarmMembers(store, nowIso, options);
    const reapedLeases = expiredReaped + reapedCrashLeases;

    let stalledMembers: readonly string[] = [];
    let stallNotifiedSeqs: readonly number[] = [];
    try {
      const stallMinutes = Math.max(
        1,
        Math.round(((policy as { swarmStallSec?: number }).swarmStallSec ?? 900) / 60),
      );
      const stallRes = monitorSwarmStalls(
        store,
        repoRoot,
        { stallMinutes },
        {
          nowMs: Number.isNaN(nowMs) ? undefined : nowMs,
          dispatchPush: options.dispatchPush,
          meshDbPath: options.meshDbPath,
          skipMeshPush: options.skipMeshPush,
        },
      );
      stalledMembers = stallRes.stalled;
      stallNotifiedSeqs = stallRes.notifiedSeqs;
      if (stallNotifiedSeqs.length > 0 && options.telemetrySink) {
        for (const member of stalledMembers) {
          emitLifecycleEvent(options.telemetrySink, "agent.stalled", "default", {
            reason: `member ${member} stalled for >=${stallMinutes}m`,
            timestamp: nowIso,
            attributes: { member },
          });
        }
      }
    } catch {
      // Swarm tables may not exist in minimal stores.
    }

    const countRow = store.get(
      "SELECT COUNT(*) AS c FROM episodic_memory WHERE status = 'active';",
    ) as { c?: number } | undefined;
    const activeEpisodesBeforeSleep = countRow?.c ?? 0;

    let sleepRan = false;
    let decayedEpisodes = 0;
    if (policy.autoSleepEnabled && activeEpisodesBeforeSleep >= policy.autoSleepMinEpisodes) {
      sleepRan = true;
      const res = runNonRemSleepConsolidation(store);
      decayedEpisodes = res.decayed.length;
    }

    const result: WatchdogTickResult = {
      ok: true,
      ranAt: nowIso,
      reapedLeases,
      activeEpisodesBeforeSleep,
      sleepRan,
      decayedEpisodes,
      sleepGrace: false,
      crashedMembers,
      stalledMembers,
      stallNotifiedSeqs,
      error: null,
    };

    if (options.onPostTick) {
      try {
        await options.onPostTick(result);
      } catch {
        // Non-blocking optional post-tick hook (e.g. ORM telemetry / escalation bridge).
      }
    }

    return result;
  } catch (err) {
    return {
      ok: false,
      ranAt: nowIso,
      reapedLeases: 0,
      activeEpisodesBeforeSleep: 0,
      sleepRan: false,
      decayedEpisodes: 0,
      sleepGrace: false,
      crashedMembers: [],
      stalledMembers: [],
      stallNotifiedSeqs: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function createWatchdog(options: {
  readonly getStore: () => BrainStorageDriver;
  readonly getRepoRoot: () => string;
  readonly onMutated?: () => Promise<void>;
  readonly onPostTick?: (result: WatchdogTickResult) => Promise<void> | void;
  readonly startTimer?: boolean;
  readonly telemetrySink?: PlanTelemetrySink;
  readonly dispatchPush?: (event: MeshPushEvent) => Promise<unknown> | void;
  readonly meshDbPath?: string;
  readonly skipMeshPush?: boolean;
}): WatchdogHandle {
  let totalTicks = 0;
  let totalLeasesReaped = 0;
  let totalSleepRuns = 0;
  let lastRunAt: string | null = null;
  let lastTickMs: number | undefined;
  let lastError: string | null = null;
  let inFlight = false;
  let stopped = false;

  const currentPolicy = () => loadWorkspacePolicy(options.getRepoRoot()).policy;
  const intervalMs = Math.max(10_000, currentPolicy().autoReapIntervalSec * 1000);

  const runOnce = async (nowIso?: string): Promise<WatchdogTickResult> => {
    const policy = currentPolicy();
    if (inFlight) {
      return {
        ok: true,
        ranAt: nowIso ?? new Date().toISOString(),
        reapedLeases: 0,
        activeEpisodesBeforeSleep: 0,
        sleepRan: false,
        decayedEpisodes: 0,
        sleepGrace: false,
        crashedMembers: [],
        stalledMembers: [],
        stallNotifiedSeqs: [],
        error: null,
      };
    }
    inFlight = true;
    try {
      const tick = await runWatchdogTick(options.getStore(), options.getRepoRoot(), policy, nowIso, {
        lastTickMs,
        intervalMs,
        telemetrySink: options.telemetrySink,
        dispatchPush: options.dispatchPush,
        meshDbPath: options.meshDbPath,
        skipMeshPush: options.skipMeshPush,
        onPostTick: options.onPostTick,
      });
      totalTicks += 1;
      totalLeasesReaped += tick.reapedLeases;
      if (tick.sleepRan) totalSleepRuns += 1;
      lastRunAt = tick.ranAt;
      const parsedRanAt = Date.parse(tick.ranAt);
      lastTickMs = Number.isNaN(parsedRanAt) ? Date.now() : parsedRanAt;
      lastError = tick.error;
      if (
        (tick.reapedLeases > 0 ||
          tick.sleepRan ||
          tick.crashedMembers.length > 0 ||
          tick.stallNotifiedSeqs.length > 0) &&
        options.onMutated
      ) {
        await options.onMutated().catch(() => {});
      }
      return tick;
    } finally {
      inFlight = false;
    }
  };

  const timer =
    options.startTimer === false
      ? null
      : setInterval(() => {
          if (!stopped) void runOnce();
        }, intervalMs);
  timer?.unref?.();

  return {
    getStatus: () => {
      const policy = currentPolicy();
      return {
        enabled: policy.autoReapEnabled || policy.autoSleepEnabled,
        running: !stopped && timer !== null,
        totalTicks,
        totalLeasesReaped,
        totalSleepRuns,
        lastRunAt,
        lastError,
        policy,
      };
    },
    runOnce,
    stop: () => {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
