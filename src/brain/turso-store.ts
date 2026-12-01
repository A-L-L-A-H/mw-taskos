/**
 * @moonwitness/plan-taskos — Turso / libSQL Storage Adapter (HTTP Pipeline)
 *
 * Turso/libSQL async storage adapter via Hrana v2 HTTP pipeline.
 * Zero required vendor packages — structural binding contracts only.
 */

import type {
  BrainMode,
  BrainRunResult,
  AsyncBrainStorageDriver,
  AsyncTransactionHandle,
  LibsqlClientLike,
  LibsqlResultSetLike,
  LibsqlTransactionLike,
  TursoHttpOptions,
  OpenAsyncBrainStoreOptions,
} from "./storage-types.js";

import { TursoHttpClient } from "./turso-http-client.js";
import {
  normalizeTursoHttpUrl,
  splitSqlStatements,
  normalizeLibsqlRow,
} from "./hrana-protocol.js";

export type { LibsqlClientLike, TursoHttpOptions, OpenAsyncBrainStoreOptions } from "./storage-types.js";
export { TursoHttpClient } from "./turso-http-client.js";
export {
  encodeHranaValue,
  decodeHranaValue,
  normalizeLibsqlRow,
  splitSqlStatements,
  normalizeTursoHttpUrl,
} from "./hrana-protocol.js";
export type { HranaValue, HranaResultSet, HranaPipelineResponse } from "./hrana-protocol.js";

// ---------------------------------------------------------------------------
// TursoBrainStore — High-Level Async Driver
// ---------------------------------------------------------------------------

export class TursoBrainStore implements AsyncBrainStorageDriver {
  readonly mode: BrainMode = "turso";
  readonly dbPath: string;
  private readonly client: LibsqlClientLike;

  constructor(source: LibsqlClientLike | TursoHttpOptions, dbPath?: string) {
    if ("execute" in source && typeof source.execute === "function") {
      this.client = source;
      this.dbPath = dbPath ?? "libsql://client";
    } else {
      const httpOptions = source as TursoHttpOptions;
      this.client = new TursoHttpClient(httpOptions);
      this.dbPath = dbPath ?? normalizeTursoHttpUrl(httpOptions.url).displayPath;
    }
  }

  async exec(sql: string): Promise<void> {
    if (typeof this.client.executeMultiple === "function") {
      await this.client.executeMultiple(sql);
      return;
    }
    const statements = splitSqlStatements(sql);
    for (const stmt of statements) {
      await this.client.execute(stmt);
    }
  }

  async run(sql: string, ...params: unknown[]): Promise<BrainRunResult> {
    const res = await this.client.execute({ sql, args: params });
    return {
      changes: res.rowsAffected ?? 0,
      lastInsertRowid: res.lastInsertRowid ?? 0,
    };
  }

  async get<T = unknown>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const res = await this.client.execute({ sql, args: params });
    return normalizeLibsqlRow<T>(res.rows[0], res.columns);
  }

  async all<T = unknown>(sql: string, ...params: unknown[]): Promise<T[]> {
    const res = await this.client.execute({ sql, args: params });
    return res.rows.map((row) => normalizeLibsqlRow<T>(row, res.columns)!);
  }

  async transactionImmediate<T>(
    fn: (tx: AsyncTransactionHandle) => Promise<T>
  ): Promise<T> {
    if (typeof this.client.transaction === "function") {
      const tx = await this.client.transaction("write");
      const txHandle: AsyncTransactionHandle = {
        exec: async (sql: string) => {
          if (typeof tx.executeMultiple === "function") {
            await tx.executeMultiple(sql);
            return;
          }
          for (const stmt of splitSqlStatements(sql)) {
            await tx.execute(stmt);
          }
        },
        run: async (sql: string, ...params: unknown[]) => {
          const res = await tx.execute({ sql, args: params });
          return {
            changes: res.rowsAffected ?? 0,
            lastInsertRowid: res.lastInsertRowid ?? 0,
          };
        },
        get: async <U = unknown>(sql: string, ...params: unknown[]) => {
          const res = await tx.execute({ sql, args: params });
          return normalizeLibsqlRow<U>(res.rows[0], res.columns);
        },
        all: async <U = unknown>(sql: string, ...params: unknown[]) => {
          const res = await tx.execute({ sql, args: params });
          return res.rows.map((row) => normalizeLibsqlRow<U>(row, res.columns)!);
        },
      };

      try {
        const result = await fn(txHandle);
        await tx.commit();
        return result;
      } catch (error) {
        await tx.rollback();
        throw error;
      } finally {
        tx.close?.();
      }
    }

    // Fallback: use connection-level BEGIN/COMMIT via exec
    await this.exec("BEGIN IMMEDIATE;");
    const fallbackHandle: AsyncTransactionHandle = {
      exec: (sql: string) => this.exec(sql),
      run: (sql: string, ...params: unknown[]) => this.run(sql, ...params),
      get: <U = unknown>(sql: string, ...params: unknown[]) => this.get<U>(sql, ...params),
      all: <U = unknown>(sql: string, ...params: unknown[]) => this.all<U>(sql, ...params),
    };
    try {
      const result = await fn(fallbackHandle);
      await this.exec("COMMIT;");
      return result;
    } catch (error) {
      await this.exec("ROLLBACK;");
      throw error;
    }
  }

  async close(): Promise<void> {
    this.client.close();
  }
}