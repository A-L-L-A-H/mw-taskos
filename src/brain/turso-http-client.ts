/**
 * @moonwitness/plan-taskos — Turso HTTP Client (Hrana v2 Pipeline)
 *
 * Low-level HTTP client for the Turso/libSQL Hrana v2 pipeline.
 */

import type { LibsqlClientLike, LibsqlResultSetLike, LibsqlTransactionLike } from "./storage-types.js";
import type { TursoHttpOptions } from "./storage-types.js";
import {
  encodeHranaValue,
  decodeHranaValue,
  normalizeLibsqlRow,
  splitSqlStatements,
  normalizeTursoHttpUrl,
  type HranaResultSet,
  type HranaPipelineResponse,
} from "./hrana-protocol.js";

function beginSqlFor(mode: "write" | "read" | "deferred"): string {
  if (mode === "read") return "BEGIN READONLY;";
  if (mode === "write") return "BEGIN IMMEDIATE;";
  return "BEGIN;";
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
    baton?: string | null,
    targetUrl?: string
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response: Response;
    try {
      response = await this.fetchFn(targetUrl ?? this.pipelineUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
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
      lastInsertRowid: result.last_insert_rowid != null ? Number(result.last_insert_rowid) : undefined,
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
    const openPayload = await this.sendPipeline([this.buildExecuteRequest(beginSqlFor(mode))]);
    const stickyUrl = openPayload.base_url
      ? normalizeTursoHttpUrl(openPayload.base_url).pipelineUrl
      : this.pipelineUrl;
    return this.createTxHandle(openPayload.baton ?? undefined, stickyUrl);
  }

  private async runInBaton(
    requests: ReadonlyArray<Record<string, unknown>>,
    baton: string | undefined,
    targetUrl: string
  ): Promise<{ res: HranaPipelineResponse; newBaton: string | undefined; nextUrl: string }> {
    const res = await this.sendPipeline(requests, baton, targetUrl);
    const nextUrl = res.base_url ? normalizeTursoHttpUrl(res.base_url).pipelineUrl : targetUrl;
    return { res, newBaton: res.baton ?? undefined, nextUrl };
  }

  private createTxHandle(initialBaton: string | undefined, initialUrl: string): LibsqlTransactionLike {
    let currentBaton = initialBaton;
    let txUrl = initialUrl;
    let finished = false;

    const runInBaton = async (requests: ReadonlyArray<Record<string, unknown>>): Promise<HranaPipelineResponse> => {
      if (finished) throw new Error("Turso HTTP transaction is already finished.");
      const result = await this.runInBaton(requests, currentBaton, txUrl);
      currentBaton = result.newBaton;
      txUrl = result.nextUrl;
      return result.res;
    };

    const finish = async (sql: "COMMIT;" | "ROLLBACK;") => {
      if (finished) return;
      try {
        await runInBaton([this.buildExecuteRequest(sql), { type: "close" }]);
      } finally {
        finished = true;
      }
    };

    return {
      execute: async (stmt) => {
        const first = (await runInBaton([this.buildExecuteRequest(stmt)])).results[0];
        if (!first || first.type !== "ok") return { columns: [], rows: [], rowsAffected: 0 } as LibsqlResultSetLike;
        return this.toResultSet(first.response.result);
      },
      executeMultiple: async (sql) => { await runInBaton([{ type: "sequence", sql }]); },
      commit: () => finish("COMMIT;"),
      rollback: () => finish("ROLLBACK;"),
      close: () => {
        if (finished) return;
        const batonToClose = currentBaton;
        const urlToClose = txUrl;
        finished = true;
        if (batonToClose && !this.closed) {
          void this.sendPipeline([{ type: "close" }], batonToClose, urlToClose).catch(() => {});
        }
      },
    };
  }

  close(): void {
    this.closed = true;
  }
}

export { TursoHttpClient };