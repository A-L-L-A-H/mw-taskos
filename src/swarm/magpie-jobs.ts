/**
 * Magpie Background Job Manager & Local Router HTTP Client (`127.0.0.1:3425/v1`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dispatchMeshPush } from "../mesh/push-dispatcher.js";

export type MagpieJobStatus = "running" | "done" | "error" | "cancelled";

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
        return;
      }
      record.status = "done";
      record.result = output;
      record.finished_at = new Date().toISOString();
      log("FINISHED OK");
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
    });

  return {
    job_id: id,
    label: record.label,
    status: record.status,
    started_at: record.started_at,
    log_file: logFile,
  };
}

export function getMagpieJobStatus(jobId?: string, tailLines = 20): MagpieJobStatusResponse {
  if (!jobId) {
    const list = [...jobs.values()].map((j) => ({
      job_id: j.id,
      label: j.label,
      status: j.status,
      started_at: j.started_at,
      finished_at: j.finished_at,
      last_progress: j.progress[j.progress.length - 1] ?? null,
    }));
    return { total: list.length, jobs: list };
  }

  const job = jobs.get(jobId);
  if (!job) {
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
