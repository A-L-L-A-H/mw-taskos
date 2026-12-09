/**
 * Relay lease reaper.
 *
 * Presence rows and claims carry a TTL. The reaper flips expired presence to
 * `offline` and deletes expired claims so a crashed device cannot hold a task
 * forever. It runs on a single interval inside the relay process; there is no
 * external scheduler.
 */

import type { NodeSqliteBrainStore } from "../brain/sqlite-store.js";

export interface RelayReaper {
  stop: () => void;
  runOnce: () => RelayReapResult;
}

export interface RelayReapResult {
  readonly presenceOfflined: number;
  readonly claimsExpired: number;
}

export function reapOnce(store: NodeSqliteBrainStore, nowIso = new Date().toISOString()): RelayReapResult {
  const presence = store.run(
    `UPDATE mesh_presence
        SET status = 'offline'
      WHERE status != 'offline'
        AND last_seen_at < datetime(?, '-' || ttl_sec || ' seconds');`,
    nowIso,
  );
  const claims = store.run(`DELETE FROM relay_claims WHERE expires_at <= ?;`, nowIso);
  return {
    presenceOfflined: Number(presence.changes ?? 0),
    claimsExpired: Number(claims.changes ?? 0),
  };
}

export function startRelayReaper(store: NodeSqliteBrainStore, intervalMs: number): RelayReaper {
  const runOnce = (): RelayReapResult => {
    try {
      return reapOnce(store);
    } catch {
      return { presenceOfflined: 0, claimsExpired: 0 };
    }
  };
  const timer = setInterval(runOnce, Math.max(5_000, intervalMs));
  timer.unref?.();
  return {
    stop: () => clearInterval(timer),
    runOnce,
  };
}
