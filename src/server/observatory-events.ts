import { EventEmitter } from "node:events";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";

export type ObservatoryEventName =
  | "plan:changed"
  | "swarm:changed"
  | "lease:changed"
  | "agent:changed"
  | "snapshot:requested";

export interface ObservatoryEventBus {
  readonly emit: (event: ObservatoryEventName) => void;
  readonly close: () => void;
}

export interface BrainDataVersionPoller {
  readonly stop: () => void;
  readonly pollOnce: () => boolean;
  readonly getLastVersion: () => number | null;
}

const DEFAULT_DATA_VERSION_POLL_MS = 300;
const SQLITE_WAL_FILE_RE = /(?:^|\/)\.brain\/|\.(?:sqlite|db)(?:-(?:wal|shm|journal))?$/i;

/**
 * Reads SQLite `PRAGMA data_version`, which increments ONLY when another connection
 * commits a write to the database file (never on the same connection's own writes).
 */
export function readBrainDataVersion(
  store: Pick<BrainStorageDriver, "mode" | "get">,
): number | null {
  if (store.mode === "memory") return null;
  try {
    const row = store.get<Record<string, unknown>>("PRAGMA data_version;");
    if (!row || typeof row !== "object") return null;
    const raw = row.data_version ?? Object.values(row)[0];
    const num = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(num) ? num : null;
  } catch {
    return null;
  }
}

/**
 * Lightweight 300ms `PRAGMA data_version` poller.
 * Fires `onExternalMutation` ONLY when an external CLI/MCP process commits to the SQLite Brain,
 * eliminating WAL file-watcher noise and daemon self-trigger loops.
 */
export function startBrainDataVersionPoller(
  store: Pick<BrainStorageDriver, "mode" | "get">,
  onExternalMutation: (version: number) => void,
  intervalMs = DEFAULT_DATA_VERSION_POLL_MS,
): BrainDataVersionPoller {
  let lastVersion = readBrainDataVersion(store);
  let stopped = false;

  const pollOnce = (): boolean => {
    if (stopped) return false;
    const current = readBrainDataVersion(store);
    if (current === null) return false;
    if (lastVersion === null) {
      lastVersion = current;
      return false;
    }
    if (current !== lastVersion) {
      lastVersion = current;
      onExternalMutation(current);
      return true;
    }
    return false;
  };

  const effectiveInterval = Math.max(50, Math.floor(intervalMs));
  const timer = setInterval(() => {
    try {
      pollOnce();
    } catch {
      // Never crash the Observatory server on transient SQLITE_BUSY/read errors.
    }
  }, effectiveInterval);
  timer.unref?.();

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
    pollOnce,
    getLastVersion: () => lastVersion,
  };
}

const OBSERVATORY_EVENTS: readonly ObservatoryEventName[] = [
  "plan:changed",
  "swarm:changed",
  "lease:changed",
  "agent:changed",
  "snapshot:requested",
];

/**
 * Creates a debounced event bus + `.plan/` manifest watcher (excluding SQLite/WAL files)
 * + optional `PRAGMA data_version` poller so external CLI/MCP Brain commits trigger SSE
 * deltas immediately without WAL file-watch thrashing or daemon self-loops.
 */
export function createObservatoryEventBus(
  repoRoot: string,
  onTrigger: (event: ObservatoryEventName) => void,
  debounceMs = 150,
  store?: Pick<BrainStorageDriver, "mode" | "get">,
  dataVersionPollMs = DEFAULT_DATA_VERSION_POLL_MS,
): ObservatoryEventBus {
  const emitter = new EventEmitter();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingEvent: ObservatoryEventName = "snapshot:requested";
  let closed = false;

  const scheduleTrigger = (event: ObservatoryEventName) => {
    if (closed) return;
    pendingEvent = event;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!closed) onTrigger(pendingEvent);
    }, debounceMs);
  };

  for (const event of OBSERVATORY_EVENTS) {
    emitter.on(event, () => scheduleTrigger(event));
  }

  let watcher: FSWatcher | null = null;
  const planDir = join(repoRoot, ".plan");
  if (existsSync(planDir)) {
    try {
      watcher = watch(planDir, { recursive: true }, (_eventType, filename) => {
        const file = typeof filename === "string" ? filename.replace(/\\/g, "/") : "";
        if (SQLITE_WAL_FILE_RE.test(file)) return;
        const kind: ObservatoryEventName = file.includes("swarm")
          ? "swarm:changed"
          : file.includes("lease")
            ? "lease:changed"
            : "plan:changed";
        scheduleTrigger(kind);
      });
      watcher.on("error", () => {
        // Ignore transient watch errors on ephemeral files or unsupported filesystems.
      });
    } catch {
      watcher = null;
    }
  }

  const dataVersionPoller = store
    ? startBrainDataVersionPoller(
        store,
        () => scheduleTrigger("plan:changed"),
        dataVersionPollMs,
      )
    : null;

  return {
    emit: (event) => {
      if (!closed) emitter.emit(event);
    },
    close: () => {
      closed = true;
      dataVersionPoller?.stop();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // Ignore close errors.
        }
        watcher = null;
      }
      emitter.removeAllListeners();
    },
  };
}
