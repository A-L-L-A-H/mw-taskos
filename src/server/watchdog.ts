/**
 * Guarded Self-Healing Daemon Watchdog (`PROP-03`).
 *
 * Idempotently reaps expired SQLite leases and consolidates idle episodic
 * memory without ever mutating Git working trees or forcing task completions.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { runNonRemSleepConsolidation } from "../brain/em-consolidation.js";
import { loadWorkspacePolicy, type WorkspacePolicy } from "../core/policy.js";
import { reapExpiredLeases } from "../runner/lease-manager.js";

export interface WatchdogTickResult {
  readonly ok: boolean;
  readonly ranAt: string;
  readonly reapedLeases: number;
  readonly activeEpisodesBeforeSleep: number;
  readonly sleepRan: boolean;
  readonly decayedEpisodes: number;
  readonly error: string | null;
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

export async function runWatchdogTick(
  store: BrainStorageDriver,
  _repoRoot: string,
  policy: WorkspacePolicy,
  nowIso = new Date().toISOString(),
): Promise<WatchdogTickResult> {
  try {
    const reapedLeases = policy.autoReapEnabled ? await reapExpiredLeases(store, nowIso) : 0;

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

    return {
      ok: true,
      ranAt: nowIso,
      reapedLeases,
      activeEpisodesBeforeSleep,
      sleepRan,
      decayedEpisodes,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      ranAt: nowIso,
      reapedLeases: 0,
      activeEpisodesBeforeSleep: 0,
      sleepRan: false,
      decayedEpisodes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function createWatchdog(options: {
  readonly getStore: () => BrainStorageDriver;
  readonly getRepoRoot: () => string;
  readonly onMutated?: () => Promise<void>;
  readonly startTimer?: boolean;
}): WatchdogHandle {
  let totalTicks = 0;
  let totalLeasesReaped = 0;
  let totalSleepRuns = 0;
  let lastRunAt: string | null = null;
  let lastError: string | null = null;
  let inFlight = false;
  let stopped = false;

  const currentPolicy = () => loadWorkspacePolicy(options.getRepoRoot()).policy;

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
        error: null,
      };
    }
    inFlight = true;
    try {
      const tick = await runWatchdogTick(options.getStore(), options.getRepoRoot(), policy, nowIso);
      totalTicks += 1;
      totalLeasesReaped += tick.reapedLeases;
      if (tick.sleepRan) totalSleepRuns += 1;
      lastRunAt = tick.ranAt;
      lastError = tick.error;
      if ((tick.reapedLeases > 0 || tick.sleepRan) && options.onMutated) {
        await options.onMutated().catch(() => {});
      }
      return tick;
    } finally {
      inFlight = false;
    }
  };

  const intervalMs = Math.max(10_000, currentPolicy().autoReapIntervalSec * 1000);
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
