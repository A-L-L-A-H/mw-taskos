/**
 * @moonwitness/plan-taskos — Brain Storage Type Contracts
 *
 * Shared type definitions for all storage adapters.
 * Zero vendor dependencies — structural contracts only.
 */

export type BrainMode = "sqlite" | "memory" | "d1" | "turso";

export interface BrainRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface TransactionHandle {
  exec(sql: string): void;
  run(sql: string, ...params: unknown[]): BrainRunResult;
  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined;
  all<T = unknown>(sql: string, ...params: unknown[]): T[];
}

export interface BrainStorageDriver {
  readonly mode: BrainMode;
  readonly dbPath: string;
  exec(sql: string): void;
  run(sql: string, ...params: unknown[]): BrainRunResult;
  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined;
  all<T = unknown>(sql: string, ...params: unknown[]): T[];
  transactionImmediate<T>(fn: (tx: TransactionHandle) => T): T;
  close(): void;
}

export interface AsyncTransactionHandle {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: unknown[]): Promise<BrainRunResult>;
  get<T = unknown>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = unknown>(sql: string, ...params: unknown[]): Promise<T[]>;
}

export interface AsyncBrainStorageDriver {
  readonly mode: BrainMode;
  readonly dbPath: string;
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: unknown[]): Promise<BrainRunResult>;
  get<T = unknown>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = unknown>(sql: string, ...params: unknown[]): Promise<T[]>;
  transactionImmediate<T>(fn: (tx: AsyncTransactionHandle) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Structural Binding Contracts (Zero Required Vendor Packages)
// ---------------------------------------------------------------------------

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

export interface LibsqlResultSetLike {
  readonly columns?: readonly string[];
  readonly rows: ReadonlyArray<Record<string, unknown> | readonly unknown[]>;
  readonly rowsAffected: number;
  readonly lastInsertRowid?: bigint | number;
}

export interface LibsqlTransactionLike {
  execute(stmt: string | { sql: string; args?: unknown[] }): Promise<LibsqlResultSetLike>;
  executeMultiple?(sql: string): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close?(): void;
}

export interface LibsqlClientLike {
  execute(stmt: string | { sql: string; args?: unknown[] }): Promise<LibsqlResultSetLike>;
  executeMultiple?(sql: string): Promise<void>;
  transaction?(mode?: "write" | "read" | "deferred"): Promise<LibsqlTransactionLike>;
  close(): void;
}

export interface TursoHttpOptions {
  readonly url: string;
  readonly authToken?: string;
  readonly fetchFn?: typeof fetch;
}

export interface OpenBrainStoreOptions {
  readonly dbPath?: string;
  readonly mode?: BrainMode;
}

export interface OpenAsyncBrainStoreOptions extends OpenBrainStoreOptions {
  readonly d1Binding?: D1DatabaseLike;
  readonly tursoClient?: LibsqlClientLike;
  readonly url?: string;
  readonly authToken?: string;
  readonly fetchFn?: typeof fetch;
  readonly useExplicitD1Transactions?: boolean;
}