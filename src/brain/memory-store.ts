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
  defaults: unknown[];
  primaryKeyIdx: number;
  rows: unknown[][];
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuotes = false;
  let quoteChar = "";
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if ((ch === "'" || ch === '"') && input[i - 1] !== "\\") {
      if (!inQuotes) {
        inQuotes = true;
        quoteChar = ch;
      } else if (ch === quoteChar) {
        inQuotes = false;
        quoteChar = "";
      }
    } else if (!inQuotes) {
      if (ch === "(") depth += 1;
      else if (ch === ")" && depth > 0) depth -= 1;
      else if (ch === delimiter && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function extractBalancedParens(sql: string, openParenIdx: number): string | null {
  let depth = 0;
  let inQuotes = false;
  let quoteChar = "";
  for (let i = openParenIdx; i < sql.length; i += 1) {
    const ch = sql[i]!;
    if ((ch === "'" || ch === '"') && sql[i - 1] !== "\\") {
      if (!inQuotes) {
        inQuotes = true;
        quoteChar = ch;
      } else if (ch === quoteChar) {
        inQuotes = false;
        quoteChar = "";
      }
    } else if (!inQuotes) {
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          return sql.slice(openParenIdx + 1, i);
        }
      }
    }
  }
  return null;
}

function compareSqlValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function likeToRegExp(pattern: string): RegExp {
  let regex = "^";
  for (const ch of pattern) {
    if (ch === "%") regex += ".*";
    else if (ch === "_") regex += ".";
    else regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${regex}$`, "is");
}

class InMemoryStore {
  private tables = new Map<string, InMemoryTable>();

  exec(sql: string): void {
    const statements = splitTopLevel(sql, ";");
    for (const rawStmt of statements) {
      const stmt = rawStmt.trim();
      if (!stmt || /^PRAGMA\s/i.test(stmt) || /^CREATE\s+INDEX\s/i.test(stmt)) continue;

      const createHeader =
        /^CREATE\s+(?:TABLE|VIRTUAL\s+TABLE)\s+(IF\s+NOT\s+EXISTS\s+)?(\w+)\s*(?:USING\s+\w+\s*)?\(/i.exec(
          stmt
        );
      if (createHeader) {
        const ifNotExists = Boolean(createHeader[1]);
        const tableName = createHeader[2]!;
        if (ifNotExists && this.tables.has(tableName)) continue;
        const parenStart = stmt.indexOf("(", createHeader[0].length - 1);
        const body = extractBalancedParens(stmt, parenStart);
        if (body !== null) {
          this.createTableFromBody(tableName, body);
        }
        continue;
      }

      if (/^INSERT\b/i.test(stmt)) {
        this.handleInsert(stmt, []);
        continue;
      }
      if (/^UPDATE\b/i.test(stmt)) {
        this.handleUpdate(stmt, []);
        continue;
      }
      if (/^DELETE\b/i.test(stmt)) {
        this.handleDelete(stmt, []);
      }
    }
  }

  private createTableFromBody(tableName: string, body: string): void {
    const defs = splitTopLevel(body, ",");
    const columns: string[] = [];
    const defaults: unknown[] = [];
    let primaryKeyIdx = -1;
    for (const rawDef of defs) {
      const def = rawDef.trim();
      if (!def) continue;
      if (/^(?:PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK|CONSTRAINT)\b/i.test(def)) {
        const pkConstraint = /^PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(def);
        if (pkConstraint) {
          const pkCols = pkConstraint[1]!.split(",").map((c) => c.trim());
          if (pkCols.length === 1) {
            primaryKeyIdx = columns.indexOf(pkCols[0]!);
          }
        }
        continue;
      }
      if (/^tokenize\s*=/i.test(def)) continue;
      const colName = def.split(/\s+/)[0]!;
      const idx = columns.length;
      columns.push(colName);
      if (/\bPRIMARY\s+KEY\b/i.test(def)) {
        primaryKeyIdx = idx;
      }
      const defaultMatch = /\bDEFAULT\s+((?:\([^)]*\))|'[^']*'|"[^"]*"|-?\d+(?:\.\d+)?|NULL)/i.exec(
        def
      );
      if (defaultMatch) {
        const rawDefault = defaultMatch[1]!.trim();
        if (/^\(strftime\(/i.test(rawDefault)) {
          defaults.push("__NOW_ISO__");
        } else {
          defaults.push(this.parseValue(rawDefault));
        }
      } else {
        defaults.push(null);
      }
    }
    this.tables.set(tableName, { columns, defaults, primaryKeyIdx, rows: [] });
  }

  private resolveDefault(val: unknown): unknown {
    return val === "__NOW_ISO__" ? new Date().toISOString() : val;
  }

  private parseValue(v: string): unknown {
    const trimmed = v.trim();
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1);
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1);
    if (/^null$/i.test(trimmed)) return null;
    if (/^strftime\(/i.test(trimmed)) return new Date().toISOString();
    if (trimmed !== "" && !Number.isNaN(Number(trimmed))) return Number(trimmed);
    return trimmed;
  }

  private handleInsert(sql: string, params: unknown[]): BrainRunResult | null {
    const match =
      /INSERT\s+(?:OR\s+(REPLACE|IGNORE)\s+)?INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\(([\s\S]+?)\)(?:\s+ON\s+CONFLICT\b[\s\S]*)?;?$/i.exec(
        sql.trim()
      );
    if (!match) return null;
    const conflictMode = match[1]?.toUpperCase();
    const isDoNothing = /\bON\s+CONFLICT\b[\s\S]*\bDO\s+NOTHING\b/i.test(sql);
    const isDoUpdate = /\bON\s+CONFLICT\b[\s\S]*\bDO\s+UPDATE\b/i.test(sql);
    const tableName = match[2]!;
    const insertCols = splitTopLevel(match[3]!, ",").map((c) => c.trim());
    const placeholders = splitTopLevel(match[4]!, ",").map((p) => p.trim());
    const table = this.tables.get(tableName);
    if (!table) return null;

    const row = table.defaults.map((d) => this.resolveDefault(d));
    let paramIdx = 0;
    for (let i = 0; i < insertCols.length; i += 1) {
      const colIdx = table.columns.indexOf(insertCols[i]!);
      const ph = placeholders[i]!;
      const val = ph === "?" ? params[paramIdx++] : this.parseValue(ph);
      if (colIdx >= 0) {
        row[colIdx] = val;
      }
    }

    if (table.primaryKeyIdx >= 0) {
      const pkVal = row[table.primaryKeyIdx];
      const existingIdx = table.rows.findIndex((r) => r[table.primaryKeyIdx] === pkVal);
      if (existingIdx >= 0) {
        if (conflictMode === "IGNORE" || isDoNothing) {
          return { changes: 0, lastInsertRowid: 0n };
        }
        if (conflictMode === "REPLACE" || isDoUpdate) {
          table.rows[existingIdx] = row;
          return { changes: 1, lastInsertRowid: BigInt(existingIdx + 1) };
        }
      }
    }

    table.rows.push(row);
    return { changes: 1, lastInsertRowid: BigInt(table.rows.length) };
  }

  private handleUpdate(sql: string, params: unknown[]): BrainRunResult | null {
    const match =
      /UPDATE\s+(\w+)\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+?))?;?$/i.exec(sql.trim());
    if (!match) return null;
    const tableName = match[1]!;
    const table = this.tables.get(tableName);
    if (!table) return null;

    const assignments = splitTopLevel(match[2]!, ",").map((part) => {
      const eqIdx = part.indexOf("=");
      return {
        col: part.slice(0, eqIdx).trim(),
        expr: part.slice(eqIdx + 1).trim(),
      };
    });

    const cursor = { index: 0 };
    const resolvedAssignments = assignments.map((a) => {
      if (a.expr === "?") {
        const val = params[cursor.index++];
        return { col: a.col, kind: "literal" as const, value: val };
      }
      const arithMatch = /^(\w+)\s*([+-])\s*(\d+)$/.exec(a.expr);
      if (arithMatch) {
        return {
          col: a.col,
          kind: "arith" as const,
          srcCol: arithMatch[1]!,
          op: arithMatch[2]!,
          delta: Number(arithMatch[3]!),
        };
      }
      return { col: a.col, kind: "literal" as const, value: this.parseValue(a.expr) };
    });

    const whereClause = match[3]?.trim();
    const predicate = whereClause
      ? this.compileWhere(whereClause, table, params.slice(cursor.index))
      : () => true;

    let changes = 0;
    for (const row of table.rows) {
      if (!predicate(row)) continue;
      changes += 1;
      for (const assign of resolvedAssignments) {
        const colIdx = table.columns.indexOf(assign.col);
        if (colIdx < 0) continue;
        if (assign.kind === "literal") {
          row[colIdx] = assign.value;
        } else {
          const srcIdx = table.columns.indexOf(assign.srcCol);
          const base = srcIdx >= 0 ? Number(row[srcIdx] ?? 0) : 0;
          row[colIdx] = assign.op === "+" ? base + assign.delta : base - assign.delta;
        }
      }
    }
    return { changes, lastInsertRowid: 0n };
  }

  private handleDelete(sql: string, params: unknown[]): BrainRunResult | null {
    const match = /DELETE\s+FROM\s+(\w+)(?:\s+WHERE\s+([\s\S]+?))?;?$/i.exec(sql.trim());
    if (!match) return null;
    const tableName = match[1]!;
    const table = this.tables.get(tableName);
    if (!table) return null;

    const whereClause = match[2]?.trim();
    if (!whereClause) {
      const changes = table.rows.length;
      table.rows = [];
      return { changes, lastInsertRowid: 0n };
    }

    const predicate = this.compileWhere(whereClause, table, params);
    const before = table.rows.length;
    table.rows = table.rows.filter((row) => !predicate(row));
    return { changes: before - table.rows.length, lastInsertRowid: 0n };
  }

  run(sql: string, ...params: unknown[]): BrainRunResult {
    const result =
      this.handleInsert(sql, params) ??
      this.handleUpdate(sql, params) ??
      this.handleDelete(sql, params);
    return result ?? { changes: 0, lastInsertRowid: 0n };
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.all<T>(sql, ...params)[0];
  }

  private splitLogical(expr: string, keyword: "AND" | "OR"): string[] {
    const parts: string[] = [];
    let current = "";
    let depth = 0;
    let inQuotes = false;
    let quoteChar = "";
    const kwRe = new RegExp(`^\\s+${keyword}\\s+`, "i");
    for (let i = 0; i < expr.length; ) {
      const ch = expr[i]!;
      if ((ch === "'" || ch === '"') && expr[i - 1] !== "\\") {
        if (!inQuotes) {
          inQuotes = true;
          quoteChar = ch;
        } else if (ch === quoteChar) {
          inQuotes = false;
          quoteChar = "";
        }
        current += ch;
        i += 1;
        continue;
      }
      if (!inQuotes) {
        if (ch === "(") depth += 1;
        else if (ch === ")" && depth > 0) depth -= 1;
        else if (depth === 0) {
          const slice = expr.slice(i);
          const m = kwRe.exec(slice);
          if (m) {
            parts.push(current.trim());
            current = "";
            i += m[0].length;
            continue;
          }
        }
      }
      current += ch;
      i += 1;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  }

  private stripOuterParens(expr: string): string {
    let trimmed = expr.trim();
    while (trimmed.startsWith("(") && trimmed.endsWith(")")) {
      const inner = extractBalancedParens(trimmed, 0);
      if (inner !== null && inner.length + 2 === trimmed.length) {
        trimmed = inner.trim();
      } else {
        break;
      }
    }
    return trimmed;
  }

  private compileWhere(
    whereSql: string,
    table: InMemoryTable,
    params: unknown[],
    cursor = { index: 0 }
  ): (row: unknown[]) => boolean {
    const clean = this.stripOuterParens(whereSql);
    const orParts = this.splitLogical(clean, "OR");
    if (orParts.length > 1) {
      const compiled = orParts.map((part) => this.compileWhere(part, table, params, cursor));
      return (row) => compiled.some((fn) => fn(row));
    }

    const andParts = this.splitLogical(clean, "AND");
    if (andParts.length > 1) {
      const compiled = andParts.map((part) => this.compileWhere(part, table, params, cursor));
      return (row) => compiled.every((fn) => fn(row));
    }

    const isNullMatch = /^([\w.]+)\s+IS\s+(NOT\s+)?NULL$/i.exec(clean);
    if (isNullMatch) {
      const colName = isNullMatch[1]!.split(".").pop()!;
      const isNot = Boolean(isNullMatch[2]);
      const colIdx = table.columns.indexOf(colName);
      return (row) => {
        const val = colIdx >= 0 ? row[colIdx] : undefined;
        const isNull = val === null || val === undefined;
        return isNot ? !isNull : isNull;
      };
    }

    const inMatch = /^([\w.]+)\s+(NOT\s+)?IN\s*\(([\s\S]+)\)$/i.exec(clean);
    if (inMatch) {
      const colName = inMatch[1]!.split(".").pop()!;
      const isNot = Boolean(inMatch[2]);
      const colIdx = table.columns.indexOf(colName);
      const items = splitTopLevel(inMatch[3]!, ",").map((item) => {
        const t = item.trim();
        return t === "?" ? params[cursor.index++] : this.parseValue(t);
      });
      return (row) => {
        const val = colIdx >= 0 ? row[colIdx] : undefined;
        const found = items.some((candidate) => candidate === val);
        return isNot ? !found : found;
      };
    }

    const likeMatch = /^([\w.]+)\s+(NOT\s+)?LIKE\s+(\?|'[^']*'|"[^"]*")$/i.exec(clean);
    if (likeMatch) {
      const colName = likeMatch[1]!.split(".").pop()!;
      const isNot = Boolean(likeMatch[2]);
      const rawPat = likeMatch[3]!.trim();
      const pat = String(rawPat === "?" ? params[cursor.index++] : this.parseValue(rawPat));
      const re = likeToRegExp(pat);
      const colIdx = table.columns.indexOf(colName);
      return (row) => {
        const val = colIdx >= 0 ? row[colIdx] : undefined;
        const matched = val !== null && val !== undefined && re.test(String(val));
        return isNot ? !matched : matched;
      };
    }

    const cmpMatch = /^([\w.]+)\s*(!=|<>|>=|<=|=|>|<)\s*([\s\S]+)$/.exec(clean);
    if (cmpMatch) {
      const colName = cmpMatch[1]!.split(".").pop()!;
      const op = cmpMatch[2]!;
      const rawRhs = cmpMatch[3]!.trim();
      const rhs = rawRhs === "?" ? params[cursor.index++] : this.parseValue(rawRhs);
      const colIdx = table.columns.indexOf(colName);
      return (row) => {
        const lhs = colIdx >= 0 ? row[colIdx] : undefined;
        if (op === "=") return lhs === rhs;
        if (op === "!=" || op === "<>") return lhs !== rhs;
        const cmp = compareSqlValues(lhs, rhs);
        if (op === ">") return cmp > 0;
        if (op === ">=") return cmp >= 0;
        if (op === "<") return cmp < 0;
        if (op === "<=") return cmp <= 0;
        return false;
      };
    }

    return () => true;
  }

  private mapSelectRow(
    row: unknown[],
    projections: ReadonlyArray<{ expr: string; col: string; alias: string }>,
    table: InMemoryTable
  ): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    for (const proj of projections) {
      const colIdx = table.columns.indexOf(proj.col);
      obj[proj.alias] = colIdx >= 0 ? row[colIdx] : undefined;
    }
    return obj;
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    const selectMatch = this.extractSelectMatch(sql);
    if (!selectMatch) return [];

    const tableName = selectMatch[2]!;
    const table = this.tables.get(tableName);
    if (!table) return [];

    const cursor = { index: 0 };
    let rows = [...table.rows];
    const whereClause = selectMatch[3]?.trim();
    if (whereClause) {
      const predicate = this.compileWhere(whereClause, table, params, cursor);
      rows = rows.filter(predicate);
    }

    const rawCols = selectMatch[1]!.trim();
    const countMatch = /^COUNT\(\*\)(?:\s+AS\s+(\w+))?$/i.exec(rawCols);
    if (countMatch) {
      const alias = countMatch[1] ?? "COUNT(*)";
      return [{ [alias]: rows.length } as T];
    }

    const orderClause = selectMatch[4]?.trim();
    if (orderClause) {
      const orderTerms = splitTopLevel(orderClause, ",").map((term) => {
        const parts = term.trim().split(/\s+/);
        const col = parts[0]!.split(".").pop()!;
        const desc = /^desc$/i.test(parts[1] ?? "");
        return { colIdx: table.columns.indexOf(col), desc };
      });
      rows.sort((a, b) => {
        for (const term of orderTerms) {
          if (term.colIdx < 0) continue;
          const cmp = compareSqlValues(a[term.colIdx], b[term.colIdx]);
          if (cmp !== 0) return term.desc ? -cmp : cmp;
        }
        return 0;
      });
    }

    const limitToken = selectMatch[5]?.trim();
    if (limitToken) {
      const limit = limitToken === "?" ? Number(params[cursor.index++] ?? 0) : parseInt(limitToken, 10);
      if (Number.isFinite(limit) && limit >= 0) {
        rows = rows.slice(0, limit);
      }
    }

    const projections = this.extractProjections(rawCols, table);
    return rows.map((row) => this.mapSelectRow(row, projections, table) as T);
  }

  private extractSelectMatch(sql: string): RegExpExecArray | null {
    return /SELECT\s+([\s\S]+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([\s\S]+?))?(?:\s+LIMIT\s+(\?|\d+))?\s*;?\s*$/i.exec(
      sql.trim()
    );
  }

  private extractProjections(
    rawColumns: string,
    table: InMemoryTable
  ): Array<{ expr: string; col: string; alias: string }> {
    if (rawColumns === "*") {
      return table.columns.map((c) => ({ expr: c, col: c, alias: c }));
    }
    return splitTopLevel(rawColumns, ",").map((raw) => {
      const trimmed = raw.trim();
      const asMatch = /^([\w.]+)\s+AS\s+(\w+)$/i.exec(trimmed);
      if (asMatch) {
        const col = asMatch[1]!.split(".").pop()!;
        return { expr: trimmed, col, alias: asMatch[2]! };
      }
      const col = trimmed.split(".").pop()!;
      return { expr: trimmed, col, alias: col };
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