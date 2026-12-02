/**
 * @moonwitness/plan-taskos — Offline Sync Queue & Pull Cursor State
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CloudSyncState, QueuedSyncMutation, SyncPushPayload } from "./types.js";

export function defaultSyncStatePath(repoRoot: string): string {
  return join(repoRoot, ".plan", ".brain", "cloud-sync-state.json");
}

export function createEmptySyncState(): CloudSyncState {
  return {
    schemaVersion: "1.0.0",
    cursor: null,
    lastPushAt: null,
    lastPullAt: null,
    queue: [],
  };
}

export function loadSyncState(statePath: string): CloudSyncState {
  if (!existsSync(statePath)) {
    return createEmptySyncState();
  }
  const raw = JSON.parse(readFileSync(statePath, "utf8")) as Partial<CloudSyncState>;
  return {
    schemaVersion: "1.0.0",
    cursor: typeof raw.cursor === "string" && raw.cursor.length > 0 ? raw.cursor : null,
    lastPushAt: typeof raw.lastPushAt === "string" ? raw.lastPushAt : null,
    lastPullAt: typeof raw.lastPullAt === "string" ? raw.lastPullAt : null,
    queue: Array.isArray(raw.queue) ? raw.queue : [],
  };
}

export function saveSyncState(statePath: string, state: CloudSyncState): void {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

export function enqueueSyncMutation(
  statePath: string,
  payload: SyncPushPayload,
  options: { nowIso?: string; error?: string } = {}
): CloudSyncState {
  const state = loadSyncState(statePath);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const existingIdx = state.queue.findIndex((item) => item.mutationId === payload.mutationId);

  const nextQueue = [...state.queue];
  if (existingIdx >= 0) {
    const prev = nextQueue[existingIdx]!;
    nextQueue[existingIdx] = {
      ...prev,
      attempts: prev.attempts + 1,
      lastError: options.error ?? prev.lastError,
      payload,
    };
  } else {
    const entry: QueuedSyncMutation = {
      mutationId: payload.mutationId,
      enqueuedAt: nowIso,
      attempts: options.error ? 1 : 0,
      lastError: options.error,
      payload,
    };
    nextQueue.push(entry);
  }

  const nextState: CloudSyncState = {
    ...state,
    queue: nextQueue,
  };
  saveSyncState(statePath, nextState);
  return nextState;
}

export function markMutationsApplied(
  statePath: string,
  appliedMutationIds: readonly string[],
  appliedAt = new Date().toISOString()
): CloudSyncState {
  const state = loadSyncState(statePath);
  const appliedSet = new Set(appliedMutationIds);
  const nextState: CloudSyncState = {
    ...state,
    lastPushAt: appliedAt,
    queue: state.queue.filter((item) => !appliedSet.has(item.mutationId)),
  };
  saveSyncState(statePath, nextState);
  return nextState;
}

export function advancePullCursor(
  statePath: string,
  nextCursor: string | null,
  pulledAt = new Date().toISOString()
): CloudSyncState {
  const state = loadSyncState(statePath);
  const effectiveCursor = nextCursor ?? state.cursor;
  const nextState: CloudSyncState = {
    ...state,
    cursor: effectiveCursor,
    lastPullAt: pulledAt,
  };
  saveSyncState(statePath, nextState);
  return nextState;
}
