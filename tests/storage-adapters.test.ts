import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import {
  D1BrainStore,
  InMemoryBrainStore,
  NodeSqliteBrainStore,
  TursoBrainStore,
  openAsyncBrainStore,
  openBrainStore,
  toAsyncBrainStore,
  type AsyncBrainStorageDriver,
  type BrainStorageDriver,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type LibsqlClientLike,
  type LibsqlResultSetLike,
} from "../src/brain/storage.js";
import { initializeBrainSchema, BRAIN_SCHEMA_VERSION, getBrainMeta } from "../src/brain/schema.js";
import { TursoHttpClient } from "../src/brain/turso-http-client.js";

const PACKAGE_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function makeD1Statement(
  rows: Map<string, { id: string; title: string }>,
  queryLog: Array<{ sql: string; params: unknown[] }>,
  sql: string,
  params: unknown[] = []
): D1PreparedStatementLike {
  return {
    bind: (...values: unknown[]) => makeD1Statement(rows, queryLog, sql, values),
    first: async <T = unknown>() => {
      queryLog.push({ sql, params });
      if (/SELECT\s+id,\s*title\s+FROM\s+items\s+WHERE\s+id\s*=\s*\?/i.test(sql)) {
        return (rows.get(String(params[0])) ?? null) as T | null;
      }
      return null;
    },
    all: async <T = unknown>() => {
      queryLog.push({ sql, params });
      if (/SELECT\s+id,\s*title\s+FROM\s+items/i.test(sql)) {
        return { results: Array.from(rows.values()) as T[], success: true, meta: {} };
      }
      return { results: [], success: true, meta: {} };
    },
    run: async () => {
      queryLog.push({ sql, params });
      if (/INSERT\s+INTO\s+items/i.test(sql)) {
        rows.set(String(params[0]), { id: String(params[0]), title: String(params[1]) });
        return { success: true, meta: { changes: 1, last_row_id: rows.size } };
      }
      if (/DELETE\s+FROM\s+items\s+WHERE\s+id\s*=\s*\?/i.test(sql)) {
        const existed = rows.delete(String(params[0]));
        return { success: true, meta: { changes: existed ? 1 : 0, last_row_id: 0 } };
      }
      return { success: true, meta: { changes: 0, last_row_id: 0 } };
    },
  };
}

function createMockD1(): {
  binding: D1DatabaseLike;
  execCalls: string[];
  queryLog: Array<{ sql: string; params: unknown[] }>;
} {
  const rows = new Map<string, { id: string; title: string }>();
  const execCalls: string[] = [];
  const queryLog: Array<{ sql: string; params: unknown[] }> = [];
  return {
    binding: {
      prepare: (query: string) => makeD1Statement(rows, queryLog, query),
      exec: async (query: string) => { execCalls.push(query); },
    },
    execCalls,
    queryLog,
  };
}

describe("brain storage adapter abstraction (SQLite / Memory / D1 / Turso)", () => {
  const tempDirs: string[] = [];
  const syncStores: BrainStorageDriver[] = [];
  const asyncStores: AsyncBrainStorageDriver[] = [];

  afterEach(async () => {
    while (syncStores.length > 0) {
      syncStores.pop()?.close();
    }
    while (asyncStores.length > 0) {
      await asyncStores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          await rm(dir, { recursive: true, force: true });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
        }
      }
    }
  });

  it("opens InMemoryBrainStore via openBrainStore and executes basic CRUD + tx", async () => {
    const store = await openBrainStore({ dbPath: ":memory:" });
    syncStores.push(store);
    expect(store).toBeInstanceOf(InMemoryBrainStore);
    expect(store.mode).toBe("memory");
    expect(store.dbPath).toBe(":memory:");

    store.exec("CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, body TEXT);");
    const inserted = store.transactionImmediate((tx) =>
      tx.run("INSERT INTO notes (id, body) VALUES (?, ?);", "n1", "hello")
    );
    expect(inserted.changes).toBe(1);
    expect(store.get<{ id: string; body: string }>("SELECT id, body FROM notes;")).toEqual({
      id: "n1",
      body: "hello",
    });
  });

  it("opens NodeSqliteBrainStore with WAL PRAGMAs, tx rollback, and idempotent close", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mw-taskos-storage-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "nested", "brain.sqlite");

    const uninit = new NodeSqliteBrainStore(dbPath);
    expect(() => uninit.exec("SELECT 1;")).toThrow(/ensureDb/);

    const store = await openBrainStore({ dbPath, mode: "sqlite" });
    syncStores.push(store);
    expect(store).toBeInstanceOf(NodeSqliteBrainStore);
    expect(store.mode).toBe("sqlite");
    expect(store.dbPath).toBe(dbPath);

    initializeBrainSchema(store);
    expect(getBrainMeta(store, "schema_version")).toBe(BRAIN_SCHEMA_VERSION);

    const fk = store.get<{ foreign_keys: number }>("PRAGMA foreign_keys;");
    expect(fk?.foreign_keys).toBe(1);

    expect(() =>
      store.transactionImmediate((tx) => {
        tx.run("INSERT INTO brain_meta (key, value) VALUES (?, ?);", "rolled_back", "yes");
        throw new Error("boom");
      })
    ).toThrow("boom");
    expect(getBrainMeta(store, "rolled_back")).toBeUndefined();

    store.close();
    store.close(); // idempotent
  });

  it("rejects async modes in synchronous openBrainStore with actionable error", async () => {
    await expect(openBrainStore({ mode: "d1" })).rejects.toThrow(/openAsyncBrainStore/);
    await expect(openBrainStore({ mode: "turso" })).rejects.toThrow(/openAsyncBrainStore/);
  });

  it("wraps synchronous SQLite driver via toAsyncBrainStore with transactional rollback", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mw-taskos-async-sqlite-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "async.sqlite");

    const asyncStore = await openAsyncBrainStore({ dbPath, mode: "sqlite" });
    asyncStores.push(asyncStore);
    expect(asyncStore.mode).toBe("sqlite");

    await asyncStore.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);");
    await asyncStore.transactionImmediate(async (tx) => {
      await tx.run("INSERT INTO kv (k, v) VALUES (?, ?);", "a", "1");
    });
    expect(await asyncStore.get<{ v: string }>("SELECT v FROM kv WHERE k = ?;", "a")).toEqual({ v: "1" });

    await expect(
      asyncStore.transactionImmediate(async (tx) => {
        await tx.run("INSERT INTO kv (k, v) VALUES (?, ?);", "b", "2");
        throw new Error("rollback");
      })
    ).rejects.toThrow("rollback");
    expect(await asyncStore.all<{ k: string }>("SELECT k FROM kv;")).toEqual([{ k: "a" }]);

    const memAsync = toAsyncBrainStore(new InMemoryBrainStore());
    asyncStores.push(memAsync);
    expect(memAsync.mode).toBe("memory");
    await memAsync.exec("CREATE TABLE m (id TEXT);");
    await memAsync.run("INSERT INTO m (id) VALUES (?);", "x");
    expect(await memAsync.all<{ id: string }>("SELECT id FROM m;")).toEqual([{ id: "x" }]);
  });

  it("supports D1BrainStore and auto-detects mode='d1' in openAsyncBrainStore", async () => {
    const mock = createMockD1();
    const store = await openAsyncBrainStore({ d1Binding: mock.binding, dbPath: "d1://taskos-prod" });
    asyncStores.push(store);

    expect(store).toBeInstanceOf(D1BrainStore);
    expect(store.mode).toBe("d1");
    expect(store.dbPath).toBe("d1://taskos-prod");

    await store.exec("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, title TEXT);");
    expect(mock.execCalls).toHaveLength(1);

    const runRes = await store.run("INSERT INTO items (id, title) VALUES (?, ?);", "T01", "First");
    expect(runRes).toEqual({ changes: 1, lastInsertRowid: 1 });
    expect(await store.get("SELECT id, title FROM items WHERE id = ?;", "T01")).toEqual({
      id: "T01",
      title: "First",
    });
    expect(await store.get("SELECT id, title FROM items WHERE id = ?;", "MISSING")).toBeUndefined();

    await store.transactionImmediate(async (tx) => {
      await tx.run("INSERT INTO items (id, title) VALUES (?, ?);", "T02", "Second");
    });
    expect(await store.all("SELECT id, title FROM items;")).toHaveLength(2);
    // D1 skips SQL BEGIN/COMMIT by default because Workers D1 forbids them via exec().
    expect(mock.execCalls.some((q) => /BEGIN/i.test(q))).toBe(false);
  });

  it("supports TursoBrainStore with injected LibsqlClientLike (object & positional rows + tx)", async () => {
    const statements: string[] = [];
    let txCommitted = false;
    let txRolledBack = false;

    const mockClient: LibsqlClientLike = {
      execute: async (stmt): Promise<LibsqlResultSetLike> => {
        const sql = typeof stmt === "string" ? stmt : stmt.sql;
        statements.push(sql);
        if (/SELECT\s+name/i.test(sql)) {
          return {
            columns: ["name", "count"],
            rows: [["alpha", 42]],
            rowsAffected: 0,
          };
        }
        return { columns: [], rows: [], rowsAffected: 1, lastInsertRowid: 7n };
      },
      executeMultiple: async (sql) => {
        statements.push(sql);
      },
      transaction: async () => ({
        execute: async (stmt) => {
          const sql = typeof stmt === "string" ? stmt : stmt.sql;
          statements.push(`TX:${sql}`);
          return { columns: ["ok"], rows: [{ ok: 1 }], rowsAffected: 1 };
        },
        commit: async () => {
          txCommitted = true;
        },
        rollback: async () => {
          txRolledBack = true;
        },
      }),
      close: () => {
        statements.push("CLOSE");
      },
    };

    const store = await openAsyncBrainStore({ tursoClient: mockClient });
    asyncStores.push(store);
    expect(store).toBeInstanceOf(TursoBrainStore);
    expect(store.mode).toBe("turso");

    await store.exec("CREATE TABLE t (name TEXT, count INTEGER);");
    expect(await store.run("INSERT INTO t VALUES (?, ?);", "alpha", 42)).toEqual({
      changes: 1,
      lastInsertRowid: 7n,
    });
    expect(await store.get("SELECT name, count FROM t;")).toEqual({ name: "alpha", count: 42 });

    await store.transactionImmediate(async (tx) => {
      const row = await tx.get<{ ok: number }>("SELECT 1 AS ok;");
      expect(row?.ok).toBe(1);
    });
    expect(txCommitted).toBe(true);
    expect(txRolledBack).toBe(false);

    await expect(
      store.transactionImmediate(async (tx) => {
        await tx.run("INSERT INTO t VALUES (?, ?);", "beta", 99);
        throw new Error("tx fail");
      })
    ).rejects.toThrow("tx fail");
    expect(txRolledBack).toBe(true);

    await store.close();
    expect(statements).toContain("CLOSE");
  });

function buildTursoBeginResponse(): Response {
  const result = { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null };
  return new Response(
    JSON.stringify({
      baton: "baton-1",
      base_url: null,
      results: [{ type: "ok", response: { type: "execute", result } }],
    }),
    { status: 200 }
  );
}

function buildTursoSelectResponse(body: Record<string, unknown>, reqCount: number): Response {
  const result = {
    cols: [{ name: "urn" }, { name: "attempts" }],
    rows: [[{ type: "text", value: "urn:mw:work:t/1" }, { type: "integer", value: "3" }]],
    affected_row_count: 0,
    last_insert_rowid: null,
  };
  return new Response(
    JSON.stringify({
      baton: body.baton ?? null,
      base_url: null,
      results: [
        { type: "ok", response: { type: "execute", result } },
        ...(reqCount > 1 ? [{ type: "ok", response: { type: "close" } }] : []),
      ],
    }),
    { status: 200 }
  );
}

function buildTursoDefaultResponse(
  body: Record<string, unknown>,
  reqs: Array<{ type: string; stmt?: { sql: string } }>
): Response {
  const emptyResult = { cols: [], rows: [], affected_row_count: 1, last_insert_rowid: "12" };
  return new Response(
    JSON.stringify({
      baton: body.baton ?? null,
      base_url: null,
      results: reqs.map((r) => ({
        type: "ok",
        response: {
          type: r.type,
          ...(r.type === "execute" ? { result: emptyResult } : {}),
        },
      })),
    }),
    { status: 200 }
  );
}

interface ParseResult {
  url: string;
  auth: string | null;
  body: Record<string, unknown>;
  firstSql: string;
  reqs: Array<{ type: string; stmt?: { sql: string } }>;
}

function parseMockFetchRequest(
  input: string | URL | Request,
  init?: RequestInit
): ParseResult {
  const url = String(input);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  const reqs = body.requests as Array<{ type: string; stmt?: { sql: string } }>;
  const firstSql = reqs[0]?.stmt?.sql ?? "";
  return { url, auth: headers.Authorization ?? null, body, firstSql, reqs };
}

  it("supports TursoBrainStore over zero-dep Hrana v2 HTTP pipeline (libsql:// -> https://, baton tx)", async () => {
    const requests: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const { url, auth, body, firstSql, reqs } = parseMockFetchRequest(input, init);
      requests.push({ url, auth, body });
      if (firstSql.startsWith("BEGIN IMMEDIATE")) return buildTursoBeginResponse();
      if (firstSql.startsWith("SELECT")) return buildTursoSelectResponse(body, reqs.length);
      return buildTursoDefaultResponse(body, reqs);
    };

    const store = await openAsyncBrainStore({
      url: "libsql://user:secret@brain-test.turso.io/",
      authToken: "tok-123",
      fetchFn: fetchMock,
    });
    asyncStores.push(store);

    expect(store.mode).toBe("turso");
    expect(store.dbPath).toBe("https://brain-test.turso.io");

    await store.exec("CREATE TABLE a (x INT); CREATE TABLE b (y INT);");
    expect(requests[0]?.url).toBe("https://brain-test.turso.io/v2/pipeline");
    expect(requests[0]?.auth).toBe("Bearer tok-123");
    expect((requests[0]?.body.requests as Array<{ type: string }>)[0]?.type).toBe("sequence");

    const row = await store.get<{ urn: string; attempts: number }>(
      "SELECT urn, attempts FROM nodes WHERE urn = ?;",
      "urn:mw:work:t/1"
    );
    expect(row).toEqual({ urn: "urn:mw:work:t/1", attempts: 3 });

    await store.transactionImmediate(async (tx) => {
      const res = await tx.run("INSERT INTO nodes (urn) VALUES (?);", "urn:mw:work:t/2");
      expect(res).toEqual({ changes: 1, lastInsertRowid: 12 });
    });

    const txSqls = requests.slice(2).map((r) => (r.body.requests as Array<{ stmt?: { sql: string } }>)[0]?.stmt?.sql);
    expect(txSqls).toEqual([
      "BEGIN IMMEDIATE;",
      "INSERT INTO nodes (urn) VALUES (?);",
      "COMMIT;",
    ]);
  });

  it("rejects Turso transaction statements after close or commit", async () => {
    const sqls: string[] = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const { body, reqs } = parseMockFetchRequest(input, init);
      for (const req of reqs) {
        if (req.stmt?.sql) sqls.push(req.stmt.sql);
      }
      if (reqs[0]?.stmt?.sql?.startsWith("BEGIN")) return buildTursoBeginResponse();
      return buildTursoDefaultResponse(body, reqs);
    };
    const client = new TursoHttpClient({ url: "libsql://brain-test.turso.io", fetchFn: fetchMock });

    const closedTx = await client.transaction("write");
    closedTx.close!();
    await expect(closedTx.execute("SELECT 1")).rejects.toThrow("Turso HTTP transaction is already finished.");
    await expect(closedTx.executeMultiple!("SELECT 2")).rejects.toThrow("Turso HTTP transaction is already finished.");

    const committedTx = await client.transaction("write");
    await committedTx.commit();
    await expect(committedTx.execute("SELECT 3")).rejects.toThrow("Turso HTTP transaction is already finished.");

    expect(sqls).toEqual(["BEGIN IMMEDIATE;", "BEGIN IMMEDIATE;", "COMMIT;"]);
  });

  it("produces bit-for-bit deterministic dist/cli.js across independent builds", async () => {
    const outA = await mkdtemp(join(tmpdir(), "mw-taskos-det-a-"));
    const outB = await mkdtemp(join(tmpdir(), "mw-taskos-det-b-"));
    tempDirs.push(outA, outB);

    const tscBin = join(PACKAGE_ROOT, "node_modules", "typescript", "bin", "tsc");
    const runBuild = (outDir: string) =>
      spawnSync(process.execPath, [tscBin, "-p", "tsconfig.json", "--outDir", outDir], {
        cwd: PACKAGE_ROOT,
        encoding: "utf8",
        windowsHide: true,
      });

    const resA = runBuild(outA);
    const resB = runBuild(outB);
    expect(resA.status).toBe(0);
    expect(resB.status).toBe(0);

    const cliA = await readFile(join(outA, "cli.js"));
    const cliB = await readFile(join(outB, "cli.js"));
    const hashA = createHash("sha256").update(cliA).digest("hex");
    const hashB = createHash("sha256").update(cliB).digest("hex");
    expect(hashA).toBe(hashB);
    expect(cliA.toString("utf8").startsWith("#!/usr/bin/env node")).toBe(true);
    // Dua kompilasi `tsc` penuh berurutan. Di runner CI 2 vCPU ini bisa jauh
    // melewati 30s, jadi beri plafon yang longgar — kegagalan nyata tetap
    // terlihat lewat assertion di atas.
  }, 180_000);
});
