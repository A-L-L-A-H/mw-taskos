import { EventEmitter } from "node:events";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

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

const OBSERVATORY_EVENTS: readonly ObservatoryEventName[] = [
  "plan:changed",
  "swarm:changed",
  "lease:changed",
  "agent:changed",
  "snapshot:requested",
];

/**
 * Creates a debounced event bus + optional `.plan/` filesystem watcher so SSE
 * updates fire immediately on local mutations without high-frequency polling.
 */
export function createObservatoryEventBus(
  repoRoot: string,
  onTrigger: (event: ObservatoryEventName) => void,
  debounceMs = 150,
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
        if (file.includes(".brain/")) return;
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

  return {
    emit: (event) => {
      if (!closed) emitter.emit(event);
    },
    close: () => {
      closed = true;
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
