/**
 * @moonwitness/plan-taskos — Cloudflare D1 Storage Adapter
 *
 * Cloudflare D1 async storage adapter.
 * Zero required vendor packages — structural binding contracts only.
 */

import type {
  BrainMode,
  BrainRunResult,
  AsyncBrainStorageDriver,
  AsyncTransactionHandle,
  D1MetaLike,
  D1ResultLike,
  D1PreparedStatementLike,
  D1DatabaseLike,
  OpenAsyncBrainStoreOptions,
} from "./storage-types.js";

export type { OpenAsyncBrainStoreOptions } from "./storage-types.js";

export class D1BrainStore implements AsyncBrainStorageDriver {
  readonly mode: BrainMode = "d1";
  readonly dbPath: string;
  private readonly binding: D1DatabaseLike;
  private readonly useExplicitTransactions: boolean;

  constructor(
    binding: D1DatabaseLike,
    options: { dbPath?: string; useExplicitTransactions?: boolean } = {}
  ) {
    this.binding = binding;
    this.dbPath = options.dbPath ?? "d1://binding";
    this.useExplicitTransactions = options.useExplicitTransactions ?? false;
  }

  private bindStatement(sql: string, params: unknown[]): D1PreparedStatementLike {
    const stmt = this.binding.prepare(sql);
    return params.length > 0 ? stmt.bind(...params) : stmt;
  }

  async exec(sql: string): Promise<void> {
    await this.binding.exec(sql);
  }

  async run(sql: string, ...params: unknown[]): Promise<BrainRunResult> {
    const res = await this.bindStatement(sql, params).run();
    return {
      changes: res.meta?.changes ?? 0,
      lastInsertRowid: res.meta?.last_row_id ?? 0,
    };
  }

  async get<T = unknown>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const row = await this.bindStatement(sql, params).first<T>();
    return row ?? undefined;
  }

  async all<T = unknown>(sql: string, ...params: unknown[]): Promise<T[]> {
    const res = await this.bindStatement(sql, params).all<T>();
    return res.results ?? [];
  }

  async transactionImmediate<T>(
    fn: (tx: AsyncTransactionHandle) => Promise<T>
  ): Promise<T> {
    const txHandle: AsyncTransactionHandle = {
      exec: (sql: string) => this.exec(sql),
      run: (sql: string, ...params: unknown[]) => this.run(sql, ...params),
      get: <U = unknown>(sql: string, ...params: unknown[]) =>
        this.get<U>(sql, ...params),
      all: <U = unknown>(sql: string, ...params: unknown[]) =>
        this.all<U>(sql, ...params),
    };

    if (!this.useExplicitTransactions) {
      return await fn(txHandle);
    }

    await this.exec("BEGIN IMMEDIATE;");
    try {
      const result = await fn(txHandle);
      await this.exec("COMMIT;");
      return result;
    } catch (error) {
      await this.exec("ROLLBACK;");
      throw error;
    }
  }

  async close(): Promise<void> {
    // D1 binding lifecycle is managed by the host Worker runtime.
  }
}