/**
 * @moonwitness/plan-taskos — Hrana v2 Protocol Types & Encoding
 *
 * Type definitions and value encoding/decoding for the Hrana v2 HTTP pipeline
 * used by Turso/libSQL.
 */

// ---------------------------------------------------------------------------
// Hrana v2 Protocol Types
// ---------------------------------------------------------------------------

export interface HranaValue {
  type: "null" | "integer" | "float" | "text" | "blob";
  value?: string | number;
  base64?: string;
}

export interface HranaResultSet {
  cols: ReadonlyArray<{ name: string | null }>;
  rows: ReadonlyArray<ReadonlyArray<HranaValue>>;
  affected_row_count: number;
  last_insert_rowid: string | null;
}

export interface HranaPipelineResponse {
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

// ---------------------------------------------------------------------------
// URL Normalization
// ---------------------------------------------------------------------------

export function normalizeTursoHttpUrl(rawUrl: string): { pipelineUrl: string; displayPath: string } {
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

// ---------------------------------------------------------------------------
// Value Encoding / Decoding
// ---------------------------------------------------------------------------

export function encodeHranaValue(value: unknown): HranaValue {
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

function decodeHranaInteger(cell: HranaValue): unknown {
  const raw = String(cell.value ?? "0");
  const asNumber = Number(raw);
  return Number.isSafeInteger(asNumber) ? asNumber : BigInt(raw);
}

export function decodeHranaValue(cell: HranaValue): unknown {
  switch (cell.type) {
    case "null":
      return null;
    case "integer":
      return decodeHranaInteger(cell);
    case "float":
      return Number(cell.value ?? 0);
    case "text":
      return String(cell.value ?? "");
    case "blob":
      return new Uint8Array(Buffer.from(cell.base64 ?? "", "base64"));
  }
}

export function normalizeLibsqlRow<T>(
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

export function splitSqlStatements(sql: string): string[] {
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