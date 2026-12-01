/** How recently a swarm member was seen. Drives the heartbeat dot in `WorkerCard`. */
export type Freshness = "fresh" | "warm" | "stale";

const FRESH_WINDOW_MS = 60_000;
const WARM_WINDOW_MS = 300_000;

/**
 * Classify member liveness from `last_active_at`.
 * Unparseable timestamps degrade to `stale` rather than throwing.
 */
export function freshnessOf(lastActiveAt: string, now = Date.now()): Freshness {
  const last = Date.parse(lastActiveAt);
  if (Number.isNaN(last)) return "stale";
  const age = now - last;
  if (age < FRESH_WINDOW_MS) return "fresh";
  if (age < WARM_WINDOW_MS) return "warm";
  return "stale";
}
