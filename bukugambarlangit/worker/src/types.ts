/**
 * @moonwitness/bukugambarlangit-worker — Structural Contracts & Domain Types
 *
 * Zero external runtime dependencies — structural D1 binding contracts
 * matching src/brain/storage-types.ts.
 */

export interface D1MetaLike {
  readonly changes?: number;
  readonly last_row_id?: number;
}

export interface D1ResultLike<T = unknown> {
  readonly results?: T[];
  readonly success?: boolean;
  readonly meta?: D1MetaLike;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = unknown>(colName?: string): Promise<T | null>;
  all<T = unknown>(): Promise<D1ResultLike<T>>;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  exec(query: string): Promise<unknown>;
  batch?<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface WorkerEnv {
  readonly DB: D1DatabaseLike;
  readonly SYNC_TOKEN?: string;
  readonly READ_TOKEN?: string;
  readonly TENANT_ID?: string;
}

export type TaskVisibility = "public" | "private";

export interface TaskRow {
  readonly tenant_id: string;
  readonly urn: string;
  readonly source: string;
  readonly visibility: TaskVisibility;
  readonly payload_json: string;
  readonly version: number;
  readonly updated_at: string;
  readonly deleted: number;
}

export interface WorkspaceRow {
  readonly tenant_id: string;
  readonly fingerprint: string;
  readonly payload_json: string;
  readonly updated_at: string;
}

export interface AppliedMutationRow {
  readonly mutation_id: string;
  readonly tenant_id: string;
  readonly applied_at: string;
}

export interface SyncAuditRow {
  readonly id: number;
  readonly tenant_id: string;
  readonly actor: string;
  readonly op: string;
  readonly urn: string | null;
  readonly occurred_at: string;
}

export interface WorkerTaskView {
  readonly tenantId?: string;
  readonly urn: string;
  readonly source: string;
  readonly visibility: TaskVisibility;
  readonly payload: unknown;
  readonly version: number;
  readonly updatedAt: string;
  readonly deleted: boolean;
}

export interface WorkerWorkspaceView {
  readonly fingerprint: string;
  readonly payload: unknown;
  readonly updatedAt: string;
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

export interface SyncPushRequest {
  readonly mutationId: string;
  readonly actor?: string;
  readonly tasks?: readonly SyncTaskMutation[];
  readonly workspaces?: readonly SyncWorkspaceMutation[];
  readonly deletions?: readonly SyncDeletionMutation[];
}

export interface SyncPushResult {
  readonly ok: true;
  readonly duplicate: boolean;
  readonly mutationId: string;
  readonly tenantId: string;
  readonly appliedAt: string;
  readonly appliedTasks: number;
  readonly appliedWorkspaces: number;
}

export interface SyncPullResult {
  readonly ok: true;
  readonly tenantId: string;
  readonly cursor: string | null;
  readonly nextCursor: string | null;
  readonly serverTime: string;
  readonly hasMore: boolean;
  readonly tasks: readonly WorkerTaskView[];
  readonly workspaces: readonly WorkerWorkspaceView[];
}
