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

  if (mode === "d1" || mode === "turso") {
    throw new Error(`openBrainStore(mode: '${mode}') is not synchronous; use openAsyncBrainStore instead`);
  }

  const store = new NodeSqliteBrainStore(dbPath);
  await store.ensureDb();
  return store;
}

export async function openAsyncBrainStore(options: OpenAsyncBrainStoreOptions = {}): Promise<AsyncBrainStorageDriver> {
  const mode = resolveAsyncMode(options);

  if (mode === "memory" || mode === "sqlite") {
    return toAsyncBrainStore(await openBrainStore({ dbPath: options.dbPath, mode }));
  }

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
  const txQueueRef: { current: Promise<unknown> } = { current: Promise.resolve() };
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
    transactionImmediate: <T>(fn: (tx: AsyncTransactionHandle) => Promise<T>): Promise<T> => {
      const run = async (): Promise<T> => {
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
      };
      const next = txQueueRef.current.then(run, run);
      txQueueRef.current = next.catch(() => {});
      return next;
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
/** Infer the async backend when the caller does not pass an explicit mode. */
function resolveAsyncMode(options: OpenAsyncBrainStoreOptions): BrainMode {
  if (options.mode) return options.mode;
  if (options.d1Binding) return "d1";
  if (
    options.tursoClient ||
    options.url ||
    (options.dbPath && /^(?:libsql|https?):\/\//i.test(options.dbPath))
  ) {
    return "turso";
  }
  if (options.dbPath === ":memory:") return "memory";
  return "sqlite";
}
