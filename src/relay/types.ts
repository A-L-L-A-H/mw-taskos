/**
 * Mesh Relay shared types.
 *
 * The relay reuses the mesh_presence / mesh_messages / mesh_push_targets
 * schema from `src/mesh/mesh-store.ts` so a client can talk to either the
 * local store or the relay without changing its data shape.
 */

export interface RelayPresenceEntry {
  readonly sessionId: string;
  readonly agent: string;
  readonly runtime: string;
  readonly repoRoot: string;
  readonly repoName: string;
  readonly branch: string;
  readonly status: "working" | "idle" | "waiting" | "offline";
  readonly activeFiles: readonly string[];
  readonly taskUrn: string;
  readonly lastSeenAt: string;
  readonly pid: number | null;
  readonly processStartTime: string;
  readonly hostId: string;
  readonly parentSession: string;
  readonly depth: number;
  readonly ttlSec: number;
  readonly liveness: "alive" | "stale" | "offline";
}

export interface RelayMessageRecord {
  readonly seq: number;
  readonly channel: string;
  readonly fromSession: string;
  readonly fromAgent: string;
  readonly fromRepo: string;
  readonly mentions: readonly string[];
  readonly text: string;
  readonly createdAt: string;
}

export interface RelayPushTarget {
  readonly targetId: string;
  readonly agent: string;
  readonly kind: "webhook" | "antigravity-conversation";
  readonly endpoint: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly events: readonly string[];
  readonly allowRemote: boolean;
  readonly createdAt: string;
}

export interface RelayClaim {
  readonly claimId: string;
  readonly taskUrn: string;
  readonly agent: string;
  readonly sessionId: string;
  readonly ownerFiles: readonly string[];
  readonly claimedAt: string;
  readonly expiresAt: string;
}

export interface RelayOptions {
  readonly port: number;
  readonly host: string;
  readonly dbPath: string;
  readonly token: string;
  /** Allow non-loopback push target endpoints. Off by default (ADR-005). */
  readonly allowRemotePush: boolean;
  /** Reap interval for stale presence rows and expired claims. */
  readonly reapIntervalMs: number;
}

export interface RelayHandle {
  readonly port: number;
  readonly url: string;
  readonly token: string;
  readonly allowRemotePush: boolean;
  close: () => Promise<void>;
}
