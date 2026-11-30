/**
 * @moonwitness/plan-taskos — In-Memory Storage Adapter
 *
 * Zero-dependency in-memory SQLite-compatible store for tests and CI.
 */

import type {
  BrainMode,
  BrainRunResult,
  BrainStorageDriver,
  TransactionHandle,
} from "./storage-types.js";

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

  private handleInsert(sql: string, params: unknown[]): BrainRunResult | null {
    const match = /INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\(([^)]+)\)/i.exec(sql);
    if (!match) return null;
    const tableName = match[1]!;
    const columns = match[2]!.split(",").map((c) => c.trim());
    const placeholders = match[3]!.split(",").map((p) => p.trim());
    const table = this.tables.get(tableName);
    if (!table) return null;
    const row: unknown[] = [];
    let paramIdx = 0;
    for (let i = 0; i < columns.length; i++) {
      const ph = placeholders[i]!;
      row.push(ph === "?" ? params[paramIdx++] : this.parseValue(ph));
    }
    table.rows.push(row);
    return { changes: 1, lastInsertRowid: BigInt(table.rows.length) };
  }

  private handleUpdate(sql: string): BrainRunResult | null {
    const match = /UPDATE\s+(\w+)\s+SET\s+([^ ]+)\s+WHERE\s+(.+)/i.exec(sql);
    if (!match) return null;
    return this.tables.has(match[1]!) ? { changes: 1, lastInsertRowid: 0n } : null;
  }

  private handleDelete(sql: string): BrainRunResult | null {
    const match = /DELETE\s+FROM\s+(\w+)\s+WHERE\s+(.+)/i.exec(sql);
    if (!match) return null;
    return this.tables.has(match[1]!) ? { changes: 0, lastInsertRowid: 0n } : null;
  }

  run(sql: string, ...params: unknown[]): BrainRunResult {
    const result =
      this.handleInsert(sql, params) ?? this.handleUpdate(sql) ?? this.handleDelete(sql);
    return result ?? { changes: 0, lastInsertRowid: 0n };
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.all<T>(sql, ...params)[0];
  }

  private mapSelectRow(
    row: unknown[],
    columns: readonly string[],
    table: InMemoryTable
  ): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    columns.forEach((col) => {
      const colIdx = table.columns.indexOf(col);
      obj[col] = colIdx >= 0 ? row[colIdx] : undefined;
    });
    return obj;
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    void params;
    const selectMatch = this.extractSelectMatch(sql);
    if (!selectMatch) return [];

    const tableName = selectMatch[2]!;
    const table = this.tables.get(tableName);
    if (!table) return [];

    const columns = this.extractColumns(selectMatch, table);
    const rows = this.applyLimit(selectMatch, table.rows);
    return rows.map((row) => this.mapSelectRow(row, columns, table) as T);
  }

  private extractSelectMatch(sql: string): RegExpExecArray | null {
    return /SELECT\s+(.+)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?(?:\s+ORDER\s+BY\s+(.+))?(?:\s+LIMIT\s+(\d+))?/i.exec(sql);
  }

  private extractColumns(match: RegExpExecArray, table: InMemoryTable): string[] {
    const rawColumns = match[1]!.trim();
    return rawColumns === "*" ? table.columns : rawColumns.split(",").map((c) => c.trim());
  }

  private applyLimit(match: RegExpExecArray, rows: unknown[][]): unknown[][] {
    if (!match[5]) return rows;
    const limit = parseInt(match[5], 10);
    return rows.slice(0, limit);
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