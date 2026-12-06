/**
 * @moonwitness/plan-taskos — Cloud Sync Types & Contracts
 */

export type TaskVisibility = "public" | "private";

export type AutoClosePolicy = "report-only" | "auto-close" | "never";

export type SyncDirection = "push" | "pull" | "both" | "status";

export interface CloudEndpointConfig {
  readonly url: string;
  readonly tenantId?: string;
  readonly syncToken?: string;
  readonly readToken?: string;
  readonly syncTokenEnv?: string;
  readonly readTokenEnv?: string;
  readonly defaultVisibility?: TaskVisibility;
}

export interface RawTaskosConfig {
  readonly schemaVersion?: string;
  readonly cloud?: Partial<CloudEndpointConfig>;
  readonly autoClosePolicy?: AutoClosePolicy;
  readonly github?: {
    readonly autoClosePolicy?: AutoClosePolicy;
  };
  readonly whatsapp?: Partial<WhatsAppNotificationConfig>;
}

/** WhatsApp operator-alert configuration, persisted in `~/.plan-taskos/config.json`. */
export interface WhatsAppNotificationConfig {
  /** Enable WhatsApp delivery for operator alerts. */
  readonly enabled: boolean;
  /** International-format phone number used for pairing-code login, e.g. "628123456789". */
  readonly phoneNumber: string;
  /** Recipient JID, e.g. "628123456789@s.whatsapp.net". */
  readonly targetJid: string;
  /** Directory holding Baileys multi-file auth state. */
  readonly authDir: string;
}

export interface ResolvedWhatsAppConfig {
  readonly enabled: boolean;
  readonly phoneNumber: string;
  readonly targetJid: string;
  readonly authDir: string;
  /** True when both phone number and target JID are present — a send can be attempted. */
  readonly configured: boolean;
  /** True when an auth-state directory already exists on disk (device was paired before). */
  readonly paired: boolean;
}

export interface ResolvedCloudConfig {
  readonly url: string;
  readonly tenantId: string;
  readonly syncToken?: string;
  readonly readToken?: string;
  readonly defaultVisibility: TaskVisibility;
}

export interface ResolvedTaskosConfig {
  readonly configPath: string;
  readonly exists: boolean;
  readonly autoClosePolicy: AutoClosePolicy;
  readonly cloud?: ResolvedCloudConfig;
}

export interface SyncTaskMutation {
  readonly urn: string;
  readonly source?: string;
  readonly visibility?: TaskVisibility;
  readonly payload?: unknown;
  readonly payloadJson?: string;
  readonly version?: number;
  readonly updatedAt?: string;
  readonly deleted?: boolean;
}

export interface SyncWorkspaceMutation {
  readonly fingerprint: string;
  readonly payload?: unknown;
  readonly payloadJson?: string;
  readonly updatedAt?: string;
}

export interface SyncDeletionMutation {
  readonly urn: string;
  readonly source?: string;
  readonly version?: number;
  readonly updatedAt?: string;
}

export interface SyncPushPayload {
  readonly mutationId: string;
  readonly actor?: string;
  readonly tasks?: readonly SyncTaskMutation[];
  readonly workspaces?: readonly SyncWorkspaceMutation[];
  readonly deletions?: readonly SyncDeletionMutation[];
}

export interface SyncPushResponse {
  readonly ok: boolean;
  readonly duplicate: boolean;
  readonly mutationId: string;
  readonly tenantId: string;
  readonly appliedAt: string;
  readonly appliedTasks: number;
  readonly appliedWorkspaces: number;
  readonly dryRun?: boolean;
}

export interface RemoteTaskView {
  readonly tenantId?: string;
  readonly urn: string;
  readonly source: string;
  readonly visibility: TaskVisibility;
  readonly payload: unknown;
  readonly version: number;
  readonly updatedAt: string;
  readonly deleted: boolean;
}

export interface RemoteWorkspaceView {
  readonly fingerprint: string;
  readonly payload: unknown;
  readonly updatedAt: string;
}

export interface SyncPullResponse {
  readonly ok: boolean;
  readonly tenantId: string;
  readonly cursor: string | null;
  readonly nextCursor: string | null;
  readonly serverTime: string;
  readonly hasMore: boolean;
  readonly tasks: readonly RemoteTaskView[];
  readonly workspaces: readonly RemoteWorkspaceView[];
  readonly dryRun?: boolean;
}

export interface QueuedSyncMutation {
  readonly mutationId: string;
  readonly enqueuedAt: string;
  readonly attempts: number;
  readonly lastError?: string;
  readonly payload: SyncPushPayload;
}

export interface CloudSyncState {
  readonly schemaVersion: "1.0.0";
  readonly cursor: string | null;
  readonly lastPushAt: string | null;
  readonly lastPullAt: string | null;
  readonly queue: readonly QueuedSyncMutation[];
}

export interface DryRunPlan {
  readonly direction: SyncDirection;
  readonly endpointUrl: string;
  readonly tenantId: string;
  readonly currentCursor: string | null;
  readonly queuedMutationsCount: number;
  readonly pendingPushPayload: SyncPushPayload | null;
  readonly plannedPullSince: string | null;
}

export interface SyncEngineResult {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly direction: SyncDirection;
  readonly endpointUrl: string;
  readonly tenantId: string;
  readonly autoClosePolicy: AutoClosePolicy;
  readonly flushedQueueCount: number;
  readonly queuedRemaining: number;
  readonly pushed?: SyncPushResponse;
  readonly pulled?: SyncPullResponse;
  readonly dryRunPlan?: DryRunPlan;
  readonly errors: readonly string[];
}
