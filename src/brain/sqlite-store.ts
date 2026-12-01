/**
 * @moonwitness/plan-taskos — Node SQLite Storage Adapter
 *
 * Uses `node:sqlite` DatabaseSync (Node 24+) or Bun's native sqlite.
 */

import type {
  BrainMode,
  BrainRunResult,
  BrainStorageDriver,
  TransactionHandle,
} from "./storage-types.js";

interface NodeSqliteStatementLike {
  run(...params: unknown[]): BrainRunResult;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface NodeSqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatementLike;
  close(): void;
}

function bunSqliteStatement(stmt: NodeSqliteStatementLike): NodeSqliteStatementLike {
  const finalize = (): void => {
    const candidate = stmt as unknown as { finalize?: () => void };
    candidate.finalize?.();
  };
  return {
    run: (...params: unknown[]): BrainRunResult => {
      try {
        return stmt.run(...params);
      } finally {
        finalize();
      }
    },
    get: (...params: unknown[]): unknown => {
      try {
        return stmt.get(...params);
      } finally {
        finalize();
      }
    },
    all: (...params: unknown[]): unknown[] => {
      try {
        return stmt.all(...params);
      } finally {
        finalize();
      }
    },
  };
}

async function openBunSqlite(dbPath: string): Promise<NodeSqliteDbLike> {
  const bunSqliteSpec = "bun:sqlite";
  const { Database } = (await import(/* @vite-ignore */ bunSqliteSpec)) as {
    Database: new (path: string) => NodeSqliteDbLike;
  };
  const bunDb = new Database(dbPath);
  return {
    exec: (sql: string): void => bunDb.exec(sql),
    prepare: (sql: string): NodeSqliteStatementLike => bunSqliteStatement(bunDb.prepare(sql)),
    close: (): void => bunDb.close(),
  };
}

async function openNodeSqlite(dbPath: string): Promise<NodeSqliteDbLike> {
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(dbPath) as unknown as NodeSqliteDbLike;
}

async function openPlatformSqlite(dbPath: string): Promise<NodeSqliteDbLike> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
  if (isBun) return openBunSqlite(dbPath);
  return openNodeSqlite(dbPath);
}

export class NodeSqliteBrainStore implements BrainStorageDriver {
  readonly mode: BrainMode = "sqlite";
  readonly dbPath: string;
  private db: NodeSqliteDbLike | undefined;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  private requireDb(): NodeSqliteDbLike {
    if (!this.db) {
      throw new Error("NodeSqliteBrainStore is not initialized; call ensureDb() before executing queries.");
    }
    return this.db;
  }

  async ensureDb(): Promise<void> {
    if (this.db) return;

    if (this.dbPath !== ":memory:") {
      const path = await import("node:path");
      const fs = await import("node:fs/promises");
      const dir = path.dirname(this.dbPath);
      if (dir !== "." && dir !== "") {
        await fs.mkdir(dir, { recursive: true });
      }
    }

    const db = await openPlatformSqlite(this.dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    this.db = db;
  }

  exec(sql: string): void {
    this.requireDb().exec(sql);
  }

  run(sql: string, ...params: unknown[]): BrainRunResult {
    return this.requireDb().prepare(sql).run(...params);
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.requireDb().prepare(sql).get(...params) as T | undefined;
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    return this.requireDb().prepare(sql).all(...params) as T[];
  }

  transactionImmediate<T>(fn: (tx: TransactionHandle) => T): T {
    const db = this.requireDb();
    db.exec("BEGIN IMMEDIATE;");
    try {
      const txHandle: TransactionHandle = {
        exec: (sql: string) => db.exec(sql),
        run: (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params),
        get: <U = unknown>(sql: string, ...params: unknown[]) => db.prepare(sql).get(...params) as U | undefined,
        all: <U = unknown>(sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as U[],
      };
      const result = fn(txHandle);
      db.exec("COMMIT;");
      return result;
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    }
  }

  close(): void {
    if (!this.db) return;
    this.db.close();
    this.db = undefined;
  }
}