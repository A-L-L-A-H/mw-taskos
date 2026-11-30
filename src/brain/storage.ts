/**
 * @moonwitness/plan-taskos — Brain Storage Facade
 *
 * Unified exports for all storage adapters. The actual implementations
 * live in their respective modules under this directory.
 */

// Type contracts
export * from "./storage-types.js";

// Sync adapters
export { InMemoryBrainStore } from "./memory-store.js";
export { NodeSqliteBrainStore } from "./sqlite-store.js";

// Async adapters
export { D1BrainStore } from "./d1-store.js";
export { TursoBrainStore } from "./turso-store.js";
export type {
  AsyncBrainStorageDriver,
  AsyncTransactionHandle,
  D1DatabaseLike,
  LibsqlClientLike,
  OpenAsyncBrainStoreOptions,
  TursoHttpOptions,
} from "./storage-types.js";

// Factory functions
import { InMemoryBrainStore } from "./memory-store.js";
import { NodeSqliteBrainStore } from "./sqlite-store.js";
import { D1BrainStore } from "./d1-store.js";
import { TursoBrainStore } from "./turso-store.js";
import type { BrainStorageDriver, BrainMode, OpenBrainStoreOptions, OpenAsyncBrainStoreOptions, AsyncBrainStorageDriver, AsyncTransactionHandle } from "./storage-types.js";

export async function openBrainStore(options: OpenBrainStoreOptions = {}): Promise<BrainStorageDriver> {
  const dbPath = options.dbPath ?? ":memory:";
  const mode = options.mode ?? (dbPath === ":memory:" ? "memory" : "sqlite");

  if (mode === "memory") {
    return new InMemoryBrainStore();
  }

  const store = new NodeSqliteBrainStore(dbPath);
  await store.ensureDb();
  return store;
}

export async function openAsyncBrainStore(options: OpenAsyncBrainStoreOptions = {}): Promise<AsyncBrainStorageDriver> {
  const mode = options.mode ?? "d1";

  if (mode === "d1") {
    if (!options.d1Binding) {
      throw new Error("openAsyncBrainStore(mode: 'd1') requires a d1Binding option");
    }
    return new D1BrainStore(options.d1Binding, {
      dbPath: options.dbPath,
      useExplicitTransactions: options.useExplicitD1Transactions,
    });
  }

  if (mode === "turso") {
    if (options.tursoClient) {
      return new TursoBrainStore(options.tursoClient, options.dbPath);
    }
    if (!options.url) {
      throw new Error("openAsyncBrainStore(mode: 'turso') requires either tursoClient or url option");
    }
    return new TursoBrainStore(
      { url: options.url, authToken: options.authToken, fetchFn: options.fetchFn },
      options.dbPath
    );
  }

  throw new Error(`Unsupported async mode: ${mode}`);
}

/**
 * Wrap a synchronous driver in the async interface.
 *
 * `openAsyncBrainStore` now only covers D1 and Turso, so this shim remains the
 * supported way to exercise the async contract against the in-memory and
 * SQLite drivers (and is used by the storage-adapter tests).
 */
export function toAsyncBrainStore(driver: BrainStorageDriver): AsyncBrainStorageDriver {
  const txHandle: AsyncTransactionHandle = {
    exec: async (sql: string) => driver.exec(sql),
    run: async (sql: string, ...params: unknown[]) => driver.run(sql, ...params),
    get: async <T = unknown>(sql: string, ...params: unknown[]) => driver.get<T>(sql, ...params),
    all: async <T = unknown>(sql: string, ...params: unknown[]) => driver.all<T>(sql, ...params),
  };

  return {
    mode: driver.mode,
    dbPath: driver.dbPath,
    exec: txHandle.exec,
    run: txHandle.run,
    get: txHandle.get,
    all: txHandle.all,
    transactionImmediate: async <T>(fn: (tx: AsyncTransactionHandle) => Promise<T>): Promise<T> => {
      if (driver.mode === "memory") {
        return await fn(txHandle);
      }
      driver.exec("BEGIN IMMEDIATE;");
      try {
        const result = await fn(txHandle);
        driver.exec("COMMIT;");
        return result;
      } catch (error) {
        driver.exec("ROLLBACK;");
        throw error;
      }
    },
    close: async () => {
      driver.close();
    },
  };
}

// Re-export for backward compatibility
export type {
  BrainStorageDriver,
  BrainRunResult,
  TransactionHandle,
  BrainMode,
} from "./storage-types.js";