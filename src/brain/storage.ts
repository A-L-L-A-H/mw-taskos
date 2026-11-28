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

// ---------------------------------------------------------------------------
// In-Memory Adapter (Zero Deps, Tests/CI)
// ---------------------------------------------------------------------------

interface InMemoryTable {
  columns: string[];
  rows: unknown[][];
}

class InMemoryStore {
  private tables = new Map<string, InMemoryTable>();

  exec(sql: string): void {
    const createMatch = /CREATE\s+(?:TABLE|VIRTUAL\s+TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(([^)]+)\)/i.exec(sql);
    if (createMatch) {
      const tableName = createMatch[1]!;
      const columns = createMatch[2]!.split(",").map((c) => c.trim().split(/\s+/)[0]!);
      this.tables.set(tableName, { columns, rows: [] });
      return;
    }

    const insertMatch = /INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\(([^)]+)\)/i.exec(sql);
    if (insertMatch) {
      const tableName = insertMatch[1]!;
      const values = this.parseValues(insertMatch[3]!);
      const table = this.tables.get(tableName);
      if (table) {
        table.rows.push(values);
      }
      return;
    }

    if (/^PRAGMA\s/i.test(sql)) {
      return;
    }
  }

  private parseValues(valuesStr: string): unknown[] {
    const values: unknown[] = [];
    let current = "";
    let inQuotes = false;
    let quoteChar = "";

    for (let i = 0; i < valuesStr.length; i++) {
      const char = valuesStr[i]!;
      if ((char === "'" || char === '"') && !inQuotes) {
        inQuotes = true;
        quoteChar = char;
      } else if (char === quoteChar && inQuotes) {
        inQuotes = false;
        quoteChar = "";
      } else if (char === "," && !inQuotes) {
        values.push(this.parseValue(current.trim()));
        current = "";
        continue;
      }
      current += char;
    }
    if (current.trim()) {
      values.push(this.parseValue(current.trim()));
    }
    return values;
  }

  private parseValue(v: string): unknown {
    if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1);
    if (v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
    if (v === "NULL" || v === "null") return null;
    if (!Number.isNaN(Number(v))) return Number(v);
    return v;
  }

  run(sql: string, ...params: unknown[]): BrainRunResult {
    const insertMatch = /INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\(([^)]+)\)/i.exec(sql);
    if (insertMatch) {
      const tableName = insertMatch[1]!;
      const columns = insertMatch[2]!.split(",").map((c) => c.trim());
      const placeholders = insertMatch[3]!.split(",").map((p) => p.trim());
      const table = this.tables.get(tableName);
      if (table) {
        const row: unknown[] = [];
        let paramIdx = 0;
        for (let i = 0; i < columns.length; i++) {
          const ph = placeholders[i]!;
          if (ph === "?") {
            row.push(params[paramIdx++]);
          } else {
            row.push(this.parseValue(ph));
          }
        }
        table.rows.push(row);
        return { changes: 1, lastInsertRowid: BigInt(table.rows.length) };
      }
    }

    const updateMatch = /UPDATE\s+(\w+)\s+SET\s+([^ ]+)\s+WHERE\s+(.+)/i.exec(sql);
    if (updateMatch) {
      const table = this.tables.get(updateMatch[1]!);
      if (table) {
        return { changes: 1, lastInsertRowid: 0n };
      }
    }

    const deleteMatch = /DELETE\s+FROM\s+(\w+)\s+WHERE\s+(.+)/i.exec(sql);
    if (deleteMatch) {
      const table = this.tables.get(deleteMatch[1]!);
      if (table) {
        return { changes: 0, lastInsertRowid: 0n };
      }
    }

    return { changes: 0, lastInsertRowid: 0n };
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.all<T>(sql, ...params)[0];
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    void params;
    const selectMatch =
      /SELECT\s+(.+)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?(?:\s+ORDER\s+BY\s+(.+))?(?:\s+LIMIT\s+(\d+))?/i.exec(sql);
    if (!selectMatch) return [];

    const tableName = selectMatch[2]!;
    const table = this.tables.get(tableName);
    if (!table) return [];

    const rawColumns = selectMatch[1]!.trim();
    const columns = rawColumns === "*" ? table.columns : rawColumns.split(",").map((c) => c.trim());

    let rows = table.rows;
    if (selectMatch[5]) {
      const limit = parseInt(selectMatch[5], 10);
      rows = rows.slice(0, limit);
    }

    return rows.map((row) => {
      const obj: Record<string, unknown> = {};
      columns.forEach((col) => {
        const colIdx = table.columns.indexOf(col);
        obj[col] = colIdx >= 0 ? row[colIdx] : undefined;
      });
      return obj as T;
    });
  }

  transactionImmediate<T>(fn: (tx: TransactionHandle) => T): T {
    return fn(this);
  }

  close(): void {
    this.tables.clear();
  }
}

export class InMemoryBrainStore implements BrainStorageDriver {
  readonly mode: BrainMode = "memory";
  readonly dbPath = ":memory:";
  private store = new InMemoryStore();

  exec(sql: string): void {
    this.store.exec(sql);
  }

  run(sql: string, ...params: unknown[]): BrainRunResult {
    return this.store.run(sql, ...params);
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.store.get<T>(sql, ...params);
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    return this.store.all<T>(sql, ...params);
  }

  transactionImmediate<T>(fn: (tx: TransactionHandle) => T): T {
    return this.store.transactionImmediate(fn);
  }

  close(): void {
    this.store.close();
  }
}

// ---------------------------------------------------------------------------
// Node SQLite Adapter (`node:sqlite` DatabaseSync)
// ---------------------------------------------------------------------------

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

async function openPlatformSqlite(dbPath: string): Promise<NodeSqliteDbLike> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
  if (isBun) {
    const bunSqliteSpec = "bun:sqlite";
    const { Database } = (await import(/* @vite-ignore */ bunSqliteSpec)) as {
      Database: new (path: string) => NodeSqliteDbLike;
    };
    const bunDb = new Database(dbPath);
    return {
      exec: (sql: string) => bunDb.exec(sql),
      prepare: (sql: string) => {
        const stmt = bunDb.prepare(sql);
        const finalize = (): void => {
          const candidate = stmt as unknown as { finalize?: () => void };
          candidate.finalize?.();
        };
        return {
          run: (...params: unknown[]) => {
            try {
              return stmt.run(...params);
            } finally {
              finalize();
            }
          },
          get: (...params: unknown[]) => {
            try {
              return stmt.get(...params);
            } finally {
              finalize();
            }
          },
          all: (...params: unknown[]) => {
            try {
              return stmt.all(...params);
            } finally {
              finalize();
            }
          },
        };
      },
      close: () => bunDb.close(),
    };
  }
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(dbPath) as unknown as NodeSqliteDbLike;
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

// ---------------------------------------------------------------------------
// Cloudflare D1 Adapter
// ---------------------------------------------------------------------------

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
    // Cloudflare Workers D1 rejects SQL BEGIN/COMMIT via exec() in production runtime.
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

  async transactionImmediate<T>(fn: (tx: AsyncTransactionHandle) => Promise<T>): Promise<T> {
    const txHandle: AsyncTransactionHandle = {
      exec: (sql: string) => this.exec(sql),
      run: (sql: string, ...params: unknown[]) => this.run(sql, ...params),
      get: <U = unknown>(sql: string, ...params: unknown[]) => this.get<U>(sql, ...params),
      all: <U = unknown>(sql: string, ...params: unknown[]) => this.all<U>(sql, ...params),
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

// ---------------------------------------------------------------------------
// Turso / libSQL Adapter (Injected Client or Zero-Dep Hrana v2 HTTP Pipeline)
// ---------------------------------------------------------------------------

interface HranaValue {
  type: "null" | "integer" | "float" | "text" | "blob";
  value?: string | number;
  base64?: string;
}

interface HranaResultSet {
  cols: ReadonlyArray<{ name: string | null }>;
  rows: ReadonlyArray<ReadonlyArray<HranaValue>>;
  affected_row_count: number;
  last_insert_rowid: string | null;
}

interface HranaPipelineResponse {
  baton: string | null;
  base_url: string | null;
  results: ReadonlyArray<
    | {
        type: "ok";
        response: {
          type: "execute" | "sequence" | "close";
          result?: HranaResultSet;
        };
      }
    | {
        type: "error";
        error: { message: string; code?: string };
      }
  >;
}

function normalizeTursoHttpUrl(rawUrl: string): { pipelineUrl: string; displayPath: string } {
  const normalized = rawUrl.trim().replace(/^libsql:\/\//i, "https://").replace(/\/+$/, "");
  let displayPath = normalized;
  try {
    const parsed = new URL(normalized);
    parsed.username = "";
    parsed.password = "";
    displayPath = parsed.toString().replace(/\/+$/, "");
  } catch {
    // Preserve raw sanitized path if non-standard URL string.
  }
  return {
    pipelineUrl: `${displayPath}/v2/pipeline`,
    displayPath,
  };
}

function encodeHranaValue(value: unknown): HranaValue {
  if (value === null || value === undefined) {
    return { type: "null" };
  }
  if (typeof value === "bigint") {
    return { type: "integer", value: value.toString() };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { type: "null" };
    }
    return Number.isInteger(value)
      ? { type: "integer", value: String(value) }
      : { type: "float", value };
  }
  if (typeof value === "boolean") {
    return { type: "integer", value: value ? "1" : "0" };
  }
  if (value instanceof Uint8Array) {
    return { type: "blob", base64: Buffer.from(value).toString("base64") };
  }
  if (typeof value === "string") {
    return { type: "text", value };
  }
  return { type: "text", value: JSON.stringify(value) };
}

function decodeHranaValue(cell: HranaValue): unknown {
  switch (cell.type) {
    case "null":
      return null;
    case "integer": {
      const raw = String(cell.value ?? "0");
      const asNumber = Number(raw);
      return Number.isSafeInteger(asNumber) ? asNumber : BigInt(raw);
    }
    case "float":
      return Number(cell.value ?? 0);
    case "text":
      return String(cell.value ?? "");
    case "blob":
      return new Uint8Array(Buffer.from(cell.base64 ?? "", "base64"));
  }
}

function normalizeLibsqlRow<T>(
  row: Record<string, unknown> | readonly unknown[] | undefined,
  columns: readonly string[] | undefined
): T | undefined {
  if (!row) return undefined;
  if (!Array.isArray(row)) {
    return row as T;
  }
  const obj: Record<string, unknown> = {};
  for (let i = 0; i < row.length; i++) {
    const colName = columns?.[i] ?? `col_${i}`;
    obj[colName] = row[i];
  }
  return obj as T;
}

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if ((ch === "'" || ch === '"') && quote === null) {
      quote = ch;
    } else if (ch === quote) {
      if (sql[i + 1] === quote) {
        current += ch;
        i++;
      } else {
        quote = null;
      }
    } else if (ch === ";" && quote === null) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

class TursoHttpClient implements LibsqlClientLike {
  private readonly pipelineUrl: string;
  private readonly authToken: string | undefined;
  private readonly fetchFn: typeof fetch;
  private closed = false;

  constructor(options: TursoHttpOptions) {
    const { pipelineUrl } = normalizeTursoHttpUrl(options.url);
    this.pipelineUrl = pipelineUrl;
    this.authToken = options.authToken;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private async sendPipeline(
    requests: ReadonlyArray<Record<string, unknown>>,
    baton?: string | null
  ): Promise<HranaPipelineResponse> {
    if (this.closed) {
      throw new Error("TursoHttpClient is closed.");
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    const body: Record<string, unknown> = { requests };
    if (baton) {
      body.baton = baton;
    }

    const response = await this.fetchFn(this.pipelineUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Turso HTTP pipeline failed (${response.status}): ${text || response.statusText}`);
    }

    const payload = (await response.json()) as HranaPipelineResponse;
    for (const item of payload.results) {
      if (item.type === "error") {
        const codePrefix = item.error.code ? `[${item.error.code}] ` : "";
        throw new Error(`Turso SQL error: ${codePrefix}${item.error.message}`);
      }
    }
    return payload;
  }

  private toResultSet(result: HranaResultSet | undefined): LibsqlResultSetLike {
    if (!result) {
      return { columns: [], rows: [], rowsAffected: 0 };
    }
    const columns = result.cols.map((c, idx) => c.name ?? `col_${idx}`);
    const rows = result.rows.map((cells) => {
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < columns.length; i++) {
        obj[columns[i]!] = decodeHranaValue(cells[i]!);
      }
      return obj;
    });
    return {
      columns,
      rows,
      rowsAffected: result.affected_row_count ?? 0,
      lastInsertRowid: result.last_insert_rowid !== null ? Number(result.last_insert_rowid) : undefined,
    };
  }

  private buildExecuteRequest(stmt: string | { sql: string; args?: unknown[] }): Record<string, unknown> {
    const sql = typeof stmt === "string" ? stmt : stmt.sql;
    const args = typeof stmt === "string" ? [] : (stmt.args ?? []);
    return {
      type: "execute",
      stmt: {
        sql,
        args: args.map(encodeHranaValue),
      },
    };
  }

  async execute(stmt: string | { sql: string; args?: unknown[] }): Promise<LibsqlResultSetLike> {
    const payload = await this.sendPipeline([this.buildExecuteRequest(stmt), { type: "close" }]);
    const first = payload.results[0];
    if (!first || first.type !== "ok") {
      return { columns: [], rows: [], rowsAffected: 0 };
    }
    return this.toResultSet(first.response.result);
  }

  async executeMultiple(sql: string): Promise<void> {
    await this.sendPipeline([{ type: "sequence", sql }, { type: "close" }]);
  }

  async transaction(mode: "write" | "read" | "deferred" = "write"): Promise<LibsqlTransactionLike> {
    const beginSql = mode === "read" ? "BEGIN READONLY;" : mode === "write" ? "BEGIN IMMEDIATE;" : "BEGIN;";
    const openPayload = await this.sendPipeline([this.buildExecuteRequest(beginSql)]);
    let currentBaton = openPayload.baton;
    let finished = false;

    const runInBaton = async (requests: ReadonlyArray<Record<string, unknown>>): Promise<HranaPipelineResponse> => {
      if (finished) {
        throw new Error("Turso HTTP transaction is already finished.");
      }
      const res = await this.sendPipeline(requests, currentBaton);
      currentBaton = res.baton;
      return res;
    };

    return {
      execute: async (stmt: string | { sql: string; args?: unknown[] }) => {
        const res = await runInBaton([this.buildExecuteRequest(stmt)]);
        const first = res.results[0];
        if (!first || first.type !== "ok") {
          return { columns: [], rows: [], rowsAffected: 0 };
        }
        return this.toResultSet(first.response.result);
      },
      executeMultiple: async (sql: string) => {
        await runInBaton([{ type: "sequence", sql }]);
      },
      commit: async () => {
        if (finished) return;
        await runInBaton([this.buildExecuteRequest("COMMIT;"), { type: "close" }]);
        finished = true;
      },
      rollback: async () => {
        if (finished) return;
        await runInBaton([this.buildExecuteRequest("ROLLBACK;"), { type: "close" }]);
        finished = true;
      },
      close: () => {
        finished = true;
      },
    };
  }

  close(): void {
    this.closed = true;
  }
}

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

  async transactionImmediate<T>(fn: (tx: AsyncTransactionHandle) => Promise<T>): Promise<T> {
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

// ---------------------------------------------------------------------------
// Sync-to-Async Adapter Wrapper & Unified Factories
// ---------------------------------------------------------------------------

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

function resolveMode(options: OpenAsyncBrainStoreOptions): BrainMode {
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

export async function openBrainStore(options: OpenBrainStoreOptions = {}): Promise<BrainStorageDriver> {
  const mode = options.mode ?? (options.dbPath === ":memory:" ? "memory" : "sqlite");
  if (mode === "d1" || mode === "turso") {
    throw new Error(
      `Storage mode "${mode}" is asynchronous; use openAsyncBrainStore() instead of openBrainStore().`
    );
  }
  if (mode === "memory" || options.dbPath === ":memory:") {
    return new InMemoryBrainStore();
  }
  const dbPath = options.dbPath ?? ".plan/.brain/taskos.sqlite";
  const store = new NodeSqliteBrainStore(dbPath);
  await store.ensureDb();
  return store;
}

export async function openAsyncBrainStore(
  options: OpenAsyncBrainStoreOptions = {}
): Promise<AsyncBrainStorageDriver> {
  const mode = resolveMode(options);

  if (mode === "d1") {
    if (!options.d1Binding) {
      throw new Error('openAsyncBrainStore({ mode: "d1" }) requires a d1Binding instance.');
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
    const url = options.url ?? options.dbPath ?? process.env.TURSO_DB_URL;
    if (!url) {
      throw new Error(
        'openAsyncBrainStore({ mode: "turso" }) requires tursoClient, url, or TURSO_DB_URL.'
      );
    }
    const authToken = options.authToken ?? process.env.TURSO_AUTH_TOKEN;
    return new TursoBrainStore({
      url,
      authToken,
      fetchFn: options.fetchFn,
    });
  }

  const syncStore = await openBrainStore({
    dbPath: options.dbPath,
    mode,
  });
  return toAsyncBrainStore(syncStore);
}
