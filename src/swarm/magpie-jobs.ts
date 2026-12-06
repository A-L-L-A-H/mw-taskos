/**
 * Magpie Background Job Manager & Local Router HTTP Client (`127.0.0.1:3425/v1`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dispatchMeshPush } from "../mesh/push-dispatcher.js";

export type MagpieJobStatus = "running" | "done" | "error" | "cancelled" | "interrupted";

/** Minimal sync SQLite surface (satisfied by `NodeSqliteBrainStore`). */
export interface MagpieJobStore {
  exec(sql: string): void;
  run(sql: string, ...params: unknown[]): unknown;
  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined;
  all<T = unknown>(sql: string, ...params: unknown[]): T[];
}

export interface MagpieJobDbRow {
  readonly job_id: string;
  readonly parent_job_id: string;
  readonly parent_session: string;
  readonly agent_name: string;
  readonly depth: number;
  readonly status: MagpieJobStatus;
  readonly model: string;
  readonly turns: number;
  readonly tokens_in: number;
  readonly tokens_out: number;
  readonly last_progress_at: string;
  readonly log_file: string;
  readonly error_text: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface MagpieJobProgressPatch {
  readonly status?: MagpieJobStatus;
  readonly model?: string;
  readonly turns?: number;
  readonly tokens_in?: number;
  readonly tokens_out?: number;
  readonly last_progress_at?: string;
  readonly log_file?: string;
  readonly error_text?: string;
}

const MAGPIE_JOBS_TABLE_DDL = `CREATE TABLE IF NOT EXISTS magpie_jobs (
  job_id TEXT PRIMARY KEY,
  parent_job_id TEXT DEFAULT '',
  parent_session TEXT DEFAULT '',
  agent_name TEXT DEFAULT '',
  depth INTEGER DEFAULT 0,
  status TEXT NOT NULL,
  model TEXT DEFAULT '',
  turns INTEGER DEFAULT 0,
  tokens_in INTEGER DEFAULT 0,
  tokens_out INTEGER DEFAULT 0,
  last_progress_at TEXT DEFAULT '',
  log_file TEXT DEFAULT '',
  error_text TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`;

function ensureMagpieJobsTable(store: MagpieJobStore): void {
  store.exec(MAGPIE_JOBS_TABLE_DDL);
}

/** Upsert a job row (creates the table on demand). */
export function recordMagpieJobToDb(
  store: MagpieJobStore,
  row: Partial<MagpieJobDbRow> & { readonly job_id: string },
): void {
  ensureMagpieJobsTable(store);
  const now = new Date().toISOString();
  store.run(
    `INSERT INTO magpie_jobs (
       job_id, parent_job_id, parent_session, agent_name, depth, status, model, turns,
       tokens_in, tokens_out, last_progress_at, log_file, error_text, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(job_id) DO UPDATE SET
       parent_job_id = excluded.parent_job_id,
       parent_session = excluded.parent_session,
       agent_name = excluded.agent_name,
       depth = excluded.depth,
       status = excluded.status,
       model = excluded.model,
       turns = excluded.turns,
       tokens_in = excluded.tokens_in,
       tokens_out = excluded.tokens_out,
       last_progress_at = excluded.last_progress_at,
       log_file = excluded.log_file,
       error_text = excluded.error_text,
       updated_at = excluded.updated_at;`,
    row.job_id,
    row.parent_job_id ?? "",
    row.parent_session ?? "",
    row.agent_name ?? "",
    row.depth ?? 0,
    row.status ?? "running",
    row.model ?? "",
    row.turns ?? 0,
    row.tokens_in ?? 0,
    row.tokens_out ?? 0,
    row.last_progress_at ?? "",
    row.log_file ?? "",
    row.error_text ?? "",
    row.created_at ?? now,
    row.updated_at ?? now,
  );
}

/** Load job rows (newest first), optionally filtered by status. */
export function loadMagpieJobsFromDb(
  store: MagpieJobStore,
  options: { readonly status?: MagpieJobStatus; readonly limit?: number } = {},
): MagpieJobDbRow[] {
  ensureMagpieJobsTable(store);
  const limit = Math.min(Math.max(1, options.limit ?? 200), 1000);
  return options.status
    ? store.all<MagpieJobDbRow>(
        `SELECT * FROM magpie_jobs WHERE status = ? ORDER BY created_at DESC LIMIT ?;`,
        options.status,
        limit,
      )
    : store.all<MagpieJobDbRow>(`SELECT * FROM magpie_jobs ORDER BY created_at DESC LIMIT ?;`, limit);
}

/** Incrementally update progress counters/status of a persisted job. Returns true when a row changed. */
export function updateMagpieJobProgress(
  store: MagpieJobStore,
  jobId: string,
  patch: MagpieJobProgressPatch,
): boolean {
  ensureMagpieJobsTable(store);
  const now = new Date().toISOString();
  const sets: string[] = ["updated_at = ?"];
  const params: unknown[] = [now];
  const add = (col: string, val: unknown): void => {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      params.push(val);
    }
  };
  add("status", patch.status);
  add("model", patch.model);
  add("turns", patch.turns);
  add("tokens_in", patch.tokens_in);
  add("tokens_out", patch.tokens_out);
  add("log_file", patch.log_file);
  add("error_text", patch.error_text);
  add("last_progress_at", patch.last_progress_at ?? now);
  const res = store.run(`UPDATE magpie_jobs SET ${sets.join(", ")} WHERE job_id = ?;`, ...params, jobId) as
    | { changes?: number | bigint }
    | undefined;
  return Number(res?.changes ?? 0) > 0;
}

/**
 * Boot recovery: any row still `running` belongs to a process that no longer exists
 * (in-memory controllers are lost on restart) -> mark `interrupted`. Returns count.
 */
export function recoverInterruptedMagpieJobsOnBoot(store: MagpieJobStore): number {
  ensureMagpieJobsTable(store);
  const now = new Date().toISOString();
  const activeIds = [...jobs.values()].filter((j) => j.status === "running").map((j) => j.id);
  const res =
    activeIds.length > 0
      ? (store.run(
          `UPDATE magpie_jobs SET status = 'interrupted', updated_at = ?,
             error_text = CASE WHEN error_text = '' THEN 'process restarted while job was running' ELSE error_text END
           WHERE status = 'running' AND job_id NOT IN (${activeIds.map(() => "?").join(", ")});`,
          now,
          ...activeIds,
        ) as { changes?: number | bigint } | undefined)
      : (store.run(
          `UPDATE magpie_jobs SET status = 'interrupted', updated_at = ?,
             error_text = CASE WHEN error_text = '' THEN 'process restarted while job was running' ELSE error_text END
           WHERE status = 'running';`,
          now,
        ) as { changes?: number | bigint } | undefined);
  return Number(res?.changes ?? 0);
}

function safeDb(fn: () => void): void {
  try {
    fn();
  } catch {
    // Persistence is best-effort; never break job execution.
  }
}

export interface MagpieJobRecord {
  readonly id: string;
  readonly label: string;
  status: MagpieJobStatus;
  readonly started_at: string;
  finished_at: string | null;
  readonly log_file: string;
  readonly progress: string[];
  result: unknown;
  error: string | null;
  readonly controller: AbortController;
}

export interface MagpieJobStatusResponse {
  readonly job_id?: string;
  readonly label?: string;
  readonly status?: MagpieJobStatus;
  readonly started_at?: string;
  readonly finished_at?: string | null;
  readonly log_file?: string;
  readonly recent_progress?: readonly string[];
  readonly result?: unknown;
  readonly error?: string | null;
  readonly total?: number;
  readonly jobs?: ReadonlyArray<{
    readonly job_id: string;
    readonly label: string;
    readonly status: MagpieJobStatus;
    readonly started_at: string;
    readonly finished_at: string | null;
    readonly last_progress: string | null;
  }>;
  readonly error_code?: string;
}

const DEFAULT_MAGPIE_BASE_URL = "http://127.0.0.1:3425/v1";
const JOBS_DIR = path.join(os.tmpdir(), "mw-taskos-magpie-jobs");
const MAX_STORED_JOBS = 40;
const MAX_PROGRESS_ENTRIES = 50;
const jobs = new Map<string, MagpieJobRecord>();

function ensureJobsDir(): void {
  fs.mkdirSync(JOBS_DIR, { recursive: true });
}

function pruneOldJobs(): void {
  if (jobs.size <= MAX_STORED_JOBS) return;
  for (const [id, job] of jobs.entries()) {
    if (job.status !== "running") {
      jobs.delete(id);
      if (jobs.size <= MAX_STORED_JOBS) break;
    }
  }
}

export function startMagpieJob(options: {
  readonly label?: string;
  readonly store?: MagpieJobStore;
  readonly parent_job_id?: string;
  readonly parent_session?: string;
  readonly agent_name?: string;
  readonly depth?: number;
  readonly model?: string;
  readonly fn: (ctx: {
    readonly signal: AbortSignal;
    readonly log: (line: string) => void;
  }) => Promise<unknown>;
}): {
  readonly job_id: string;
  readonly label: string;
  readonly status: MagpieJobStatus;
  readonly started_at: string;
  readonly log_file: string;
} {
  ensureJobsDir();
  pruneOldJobs();

  const id = `job-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
  const logFile = path.join(JOBS_DIR, `${id}.log`);
  const controller = new AbortController();

  const record: MagpieJobRecord = {
    id,
    label: options.label || "magpie-job",
    status: "running",
    started_at: new Date().toISOString(),
    finished_at: null,
    log_file: logFile,
    progress: [],
    result: null,
    error: null,
    controller,
  };
  jobs.set(id, record);

  const store = options.store;
  const persist = (extra: MagpieJobProgressPatch = {}): void => {
    if (!store) return;
    safeDb(() => {
      const now = new Date().toISOString();
      if (!updateMagpieJobProgress(store, id, { status: record.status, error_text: record.error ?? undefined, ...extra, last_progress_at: now })) {
        recordMagpieJobToDb(store, {
          job_id: id,
          parent_job_id: options.parent_job_id,
          parent_session: options.parent_session,
          agent_name: options.agent_name ?? record.label,
          depth: options.depth,
          status: record.status,
          model: options.model,
          log_file: logFile,
          error_text: record.error ?? "",
          created_at: record.started_at,
          last_progress_at: now,
        });
      }
    });
  };
  persist();
  const log = (line: string): void => {
    const entry = `[${new Date().toISOString()}] ${line}`;
    record.progress.push(entry);
    if (record.progress.length > MAX_PROGRESS_ENTRIES) record.progress.shift();
    try {
      fs.appendFileSync(logFile, `${entry}\n`, "utf8");
    } catch {
      // Ignore transient disk log failures.
    }
  };

  log(`STARTED ${record.label}`);

  Promise.resolve()
    .then(() => options.fn({ signal: controller.signal, log }))
    .then((output) => {
      if (controller.signal.aborted) {
        record.status = "cancelled";
        record.finished_at = new Date().toISOString();
        log("CANCELLED");
        persist();
        return;
      }
      record.status = "done";
      record.result = output;
      record.finished_at = new Date().toISOString();
      log("FINISHED OK");
      persist();
      void dispatchMeshPush({
        kind: "job_done",
        payload: {
          job_id: record.id,
          label: record.label,
          status: record.status,
          finished_at: record.finished_at,
        },
      }).catch(() => {});
    })
    .catch((err: unknown) => {
      record.finished_at = new Date().toISOString();
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        record.status = "cancelled";
        log("CANCELLED");
      } else {
        record.status = "error";
        record.error = err instanceof Error ? err.message : String(err);
        log(`ERROR: ${record.error}`);
        persist();
        void dispatchMeshPush({
          kind: "job_error",
          payload: {
            job_id: record.id,
            label: record.label,
            status: record.status,
            error: record.error,
            finished_at: record.finished_at,
          },
        }).catch(() => {});
      }
      if (record.status === "cancelled") persist();
    });

  return {
    job_id: id,
    label: record.label,
    status: record.status,
    started_at: record.started_at,
    log_file: logFile,
  };
}

export function getMagpieJobStatus(
  jobId?: string,
  tailLines = 20,
  store?: MagpieJobStore,
): MagpieJobStatusResponse {
  if (!jobId) {
    const byId = new Map<
      string,
      {
        readonly job_id: string;
        readonly label: string;
        readonly status: MagpieJobStatus;
        readonly started_at: string;
        readonly finished_at: string | null;
        readonly last_progress: string | null;
      }
    >();
    if (store) {
      for (const row of loadMagpieJobsFromDb(store)) {
        byId.set(row.job_id, {
          job_id: row.job_id,
          label: row.agent_name || row.job_id,
          status: row.status,
          started_at: row.created_at,
          finished_at: row.status === "running" ? null : row.updated_at,
          last_progress: row.last_progress_at || null,
        });
      }
    }
    for (const j of jobs.values()) {
      byId.set(j.id, {
        job_id: j.id,
        label: j.label,
        status: j.status,
        started_at: j.started_at,
        finished_at: j.finished_at,
        last_progress: j.progress[j.progress.length - 1] ?? null,
      });
    }
    const list = [...byId.values()];
    return { total: list.length, jobs: list };
  }

  const job = jobs.get(jobId);
  if (!job) {
    if (store) {
      ensureMagpieJobsTable(store);
      const row = store.get<MagpieJobDbRow>(`SELECT * FROM magpie_jobs WHERE job_id = ?;`, jobId);
      if (row) {
        return {
          job_id: row.job_id,
          label: row.agent_name || row.job_id,
          status: row.status,
          started_at: row.created_at,
          finished_at: row.status === "running" ? null : row.updated_at,
          log_file: row.log_file,
          recent_progress: row.last_progress_at ? [row.last_progress_at] : [],
          ...(row.error_text ? { error: row.error_text } : {}),
        };
      }
    }
    return { error: `Unknown job_id: ${jobId}`, error_code: "JOB_NOT_FOUND" };
  }

  const tail = Math.min(Math.max(Number(tailLines) || 20, 1), MAX_PROGRESS_ENTRIES);
  return {
    job_id: job.id,
    label: job.label,
    status: job.status,
    started_at: job.started_at,
    finished_at: job.finished_at,
    log_file: job.log_file,
    recent_progress: job.progress.slice(-tail),
    ...(job.status === "done" ? { result: job.result } : {}),
    ...(job.status === "error" ? { error: job.error } : {}),
  };
}

export function cancelMagpieJob(jobId: string): {
  readonly ok: boolean;
  readonly job_id?: string;
  readonly status?: MagpieJobStatus;
  readonly message?: string;
  readonly error?: string;
} {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, error: `Unknown job_id: ${jobId}` };
  if (job.status !== "running") {
    return { ok: false, job_id: jobId, status: job.status, message: "Job is no longer running." };
  }
  job.controller.abort(new Error("Cancelled by orchestrator"));
  job.status = "cancelled";
  job.finished_at = new Date().toISOString();
  return { ok: true, job_id: jobId, status: "cancelled" };
}

export function resetMagpieJobsForTest(): void {
  for (const job of jobs.values()) {
    if (job.status === "running") {
      job.controller.abort(new Error("Test reset"));
    }
  }
  jobs.clear();
}

export interface MagpieRouterCallOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export type MagpieRouterCaller = <T = unknown>(
  apiPath: string,
  options?: MagpieRouterCallOptions,
) => Promise<T>;

export function resolveMagpieBaseUrl(override?: string): string {
  const explicit = override?.trim();
  if (explicit) {
    const parsed = new URL(explicit);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Invalid MAGPIE_BASE_URL protocol: ${parsed.protocol}`);
    }
    return parsed.toString().replace(/\/+$/, "");
  }
  const fromEnv = process.env.MAGPIE_BASE_URL?.trim();
  if (fromEnv) {
    const parsed = new URL(fromEnv);
    const normalized = parsed.toString().replace(/\/+$/, "");
    if (!isLoopbackBaseUrl(normalized)) {
      throw new Error(`MAGPIE_BASE_URL env override must target loopback (got ${parsed.hostname})`);
    }
    return normalized;
  }
  return DEFAULT_MAGPIE_BASE_URL;
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function isLoopbackBaseUrl(baseUrl: string): boolean {
  const hostname = new URL(baseUrl).hostname.toLowerCase();
  return LOOPBACK_HOSTNAMES.has(hostname) || LOOPBACK_HOSTNAMES.has(`[${hostname}]`);
}

export async function callMagpieRouter<T = unknown>(
  apiPath: string,
  options: MagpieRouterCallOptions = {},
): Promise<T> {
  const baseUrl = resolveMagpieBaseUrl(options.baseUrl);
  const relPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const url = `${baseUrl}${relPath}`;
  const fetchFn = options.fetchImpl ?? fetch;
  const apiKeyRaw = options.apiKey?.trim() || process.env.MAGPIE_API_KEY?.trim() || "magpie";
  const apiKey = apiKeyRaw.replace(/[\r\n\x00-\x1f\x7f]/g, "").slice(0, 256);
  const timeoutMs = options.timeoutMs ?? 120_000;

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`Magpie request timeout after ${timeoutMs}ms`)),
    timeoutMs,
  );
  const onExternalAbort = (): void => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) controller.abort(options.signal.reason);
    else options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const res = await fetchFn(url, {
      method: options.method ?? "GET",
      headers: {
        ...(isLoopbackBaseUrl(baseUrl) ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers ?? {}),
      },
      body: options.body,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Magpie HTTP ${res.status} on ${relPath}: ${text.slice(0, 300)}`);
    }
    return text ? (JSON.parse(text) as T) : ({} as T);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function listMagpieModels(
  options: { readonly baseUrl?: string; readonly fetchImpl?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<unknown> {
  return callMagpieRouter("/models", {
    method: "GET",
    baseUrl: options.baseUrl,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    timeoutMs: 10_000,
  });
}
