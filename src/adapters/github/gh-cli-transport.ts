/**
 * GitHub CLI (`gh`) transport satisfying `GitHubTransport` with multi-account
 * discovery, memory-only per-account token retrieval, pagination, and
 * rate-limit header handling/backoff.
 *
 * Security invariant: Tokens are retrieved via `gh auth token` and kept ONLY
 * in a private in-memory Map. They are NEVER written to disk, logs, SQLite,
 * task records, serialized JSON, or thrown errors.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { redactSensitiveText } from "../../core/redaction.js";
import type {
  GitHubCreateIssueInput,
  GitHubIssue,
  GithubIssueOrNull,
  GitHubTransport,
  GitHubUpdateIssueInput,
} from "./types.js";

const execFileAsync = promisify(execFile);

export const DEFAULT_GITHUB_HOSTNAME = "github.com";
export const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";

export interface GhAuthAccount {
  readonly login: string;
  readonly hostname: string;
  readonly active: boolean;
}

export interface GhExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type GhExecFn = (args: readonly string[]) => Promise<GhExecResult>;

export interface RateLimitInfo {
  readonly limit?: number;
  readonly remaining?: number;
  readonly resetAtMs?: number;
  readonly retryAfterMs?: number;
  readonly exhausted: boolean;
  readonly updatedAtMs: number;
}

export interface GitHubApiLabel {
  readonly name?: string;
}

export interface GitHubApiUser {
  readonly login: string;
}

export interface GitHubApiRepository {
  readonly name?: string;
  readonly full_name?: string;
  readonly owner?: {
    readonly login?: string;
  };
}

export interface GitHubApiIssue {
  readonly id?: number;
  readonly number: number;
  readonly title: string;
  readonly body?: string | null;
  readonly state: "open" | "closed" | string;
  readonly labels?: readonly (string | GitHubApiLabel)[];
  readonly assignee?: GitHubApiUser | null;
  readonly assignees?: readonly GitHubApiUser[];
  readonly html_url?: string;
  readonly repository_url?: string;
  readonly repository?: GitHubApiRepository;
  readonly created_at?: string;
  readonly updated_at?: string;
  readonly closed_at?: string | null;
  readonly pull_request?: unknown;
}

export interface GhCliIssueRecord extends GitHubIssue {
  readonly account: string;
  readonly owner: string;
  readonly repo: string;
  readonly assignees: readonly string[];
  readonly htmlUrl?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly closedAt?: string | null;
}

export interface ListAssignedIssuesOptions {
  readonly account: string;
  readonly hostname?: string;
  readonly since?: string;
  readonly state?: "open" | "closed" | "all";
  readonly labels?: readonly string[];
  readonly repo?: string;
  readonly perPage?: number;
  readonly maxPages?: number;
  readonly includePullRequests?: boolean;
}

export interface ListAssignedIssuesResult {
  readonly account: string;
  readonly issues: readonly GhCliIssueRecord[];
  readonly rateLimit?: RateLimitInfo;
  readonly pagesFetched: number;
}

export interface GhCliTransportOptions {
  /** Default `owner/repo` used by single-repo `GitHubTransport` methods. */
  readonly repo?: string;
  /** GitHub hostname (defaults to `github.com`). */
  readonly hostname?: string;
  /** Default login for single-repo `GitHubTransport` methods. */
  readonly account?: string;
  /** GitHub REST API base URL (defaults to `https://api.github.com`). */
  readonly apiBaseUrl?: string;
  /** Injectable `gh` CLI runner (useful for unit tests). */
  readonly execGh?: GhExecFn;
  /** Injectable `fetch` implementation (useful for unit tests). */
  readonly fetchFn?: typeof fetch;
  /** Injectable sleep helper for rate-limit backoff tests. */
  readonly sleepFn?: (ms: number) => Promise<void>;
  /** Injectable clock (epoch ms) for deterministic rate-limit calculations. */
  readonly nowFn?: () => number;
  /** Maximum retries on HTTP 429 or secondary/primary 403 rate limits. Default: 3. */
  readonly maxRetries?: number;
  /** Base backoff in ms when rate-limit headers do not specify a wait. Default: 1000. */
  readonly baseBackoffMs?: number;
  /** Maximum single backoff sleep in ms. Default: 60000. */
  readonly maxBackoffMs?: number;
  /** Wait before sending if cached `remaining === 0` and `resetAtMs > now`. Default: true. */
  readonly preemptiveRateLimitWait?: boolean;
}

async function defaultExecGh(args: readonly string[]): Promise<GhExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync("gh", [...args], {
      encoding: "utf8",
      windowsHide: true,
    });
    return { stdout: stdout ?? "", stderr: stderr ?? "", exitCode: 0 };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string };
    if (e.code === "ENOENT") {
      throw new Error("gh CLI binary not found in PATH");
    }
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? e.message ?? "",
      exitCode: typeof e.code === "number" ? e.code : 1,
    };
  }
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRepoSlug(repoSlug: string): { owner: string; repo: string } {
  const parts = repoSlug.trim().split("/").filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`Invalid GitHub repository slug: ${JSON.stringify(repoSlug)}`);
  }
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Parse `gh auth status` output into authenticated accounts across hostnames.
 */
export function parseGhAuthStatus(
  output: string,
  defaultHostname: string = DEFAULT_GITHUB_HOSTNAME
): GhAuthAccount[] {
  const accounts: GhAuthAccount[] = [];
  const seen = new Set<string>();
  let currentHostname = defaultHostname;
  let lastIndex = -1;

  const lines = output.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Top-level host header, e.g. "github.com" or "ghe.example.com"
    if (!/^\s/.test(rawLine) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmed)) {
      currentHostname = trimmed;
      continue;
    }

    if (/failed to log in/i.test(trimmed)) {
      continue;
    }

    const accountMatch = /logged in to\s+(\S+)\s+(?:account|as)\s+([^\s(]+)/i.exec(trimmed);
    if (accountMatch) {
      const hostname = accountMatch[1] || currentHostname;
      const login = accountMatch[2];
      const key = `${hostname.toLowerCase()}:${login.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        accounts.push({ login, hostname, active: false });
        lastIndex = accounts.length - 1;
      } else {
        lastIndex = accounts.findIndex(
          (a) => `${a.hostname.toLowerCase()}:${a.login.toLowerCase()}` === key
        );
      }
      continue;
    }

    const activeMatch = /^-\s*Active account:\s*(true|false)\b/i.exec(trimmed);
    if (activeMatch && lastIndex >= 0) {
      const prev = accounts[lastIndex];
      accounts[lastIndex] = {
        ...prev,
        active: activeMatch[1].toLowerCase() === "true",
      };
    }
  }

  // If no explicit active flag was emitted (e.g. older `gh` CLI), mark first per host active.
  const activeHosts = new Set(accounts.filter((a) => a.active).map((a) => a.hostname.toLowerCase()));
  for (let i = 0; i < accounts.length; i++) {
    const hostKey = accounts[i].hostname.toLowerCase();
    if (!activeHosts.has(hostKey)) {
      accounts[i] = { ...accounts[i], active: true };
      activeHosts.add(hostKey);
    }
  }

  return accounts;
}

function parseLinkNext(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(",");
  for (const part of parts) {
    const match = /<([^>]+)>\s*;\s*rel="next"/i.exec(part);
    if (match) return match[1];
  }
  return null;
}

function parseHeaderNumber(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

function parseRetryAfterMs(headers: Headers, nowMs: number): number | undefined {
  const raw = headers.get("retry-after");
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return undefined;
}

function extractOwnerRepoFromApiIssue(
  item: GitHubApiIssue,
  fallback?: { owner: string; repo: string }
): { owner: string; repo: string } {
  const fullName = item.repository?.full_name;
  if (fullName && fullName.includes("/")) {
    return parseRepoSlug(fullName);
  }
  if (item.repository?.owner?.login && item.repository?.name) {
    return { owner: item.repository.owner.login, repo: item.repository.name };
  }
  if (item.repository_url) {
    const match = /\/repos\/([^/]+)\/([^/]+)$/i.exec(item.repository_url);
    if (match) return { owner: match[1], repo: match[2] };
  }
  if (item.html_url) {
    const match = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/(?:issues|pull)\/\d+/i.exec(item.html_url);
    if (match) return { owner: match[1], repo: match[2] };
  }
  if (fallback) return fallback;
  throw new Error(`Unable to determine owner/repo for GitHub issue #${item.number}`);
}

function mapApiIssueToGitHubIssue(item: GitHubApiIssue): GitHubIssue {
  const labels = (item.labels ?? [])
    .map((l) => (typeof l === "string" ? l : l.name ?? ""))
    .filter((l) => l.length > 0);
  return {
    issueNumber: item.number,
    title: item.title,
    body: item.body ?? "",
    labels,
    state: item.state === "closed" ? "closed" : "open",
  };
}

function mapApiIssueToRecord(
  item: GitHubApiIssue,
  account: string,
  fallbackRepo?: { owner: string; repo: string }
): GhCliIssueRecord {
  const base = mapApiIssueToGitHubIssue(item);
  const { owner, repo } = extractOwnerRepoFromApiIssue(item, fallbackRepo);
  const assigneeSet = new Set<string>();
  if (item.assignee?.login) assigneeSet.add(item.assignee.login);
  for (const u of item.assignees ?? []) {
    if (u?.login) assigneeSet.add(u.login);
  }
  return {
    ...base,
    account,
    owner,
    repo,
    assignees: [...assigneeSet],
    ...(item.html_url ? { htmlUrl: item.html_url } : {}),
    ...(item.created_at ? { createdAt: item.created_at } : {}),
    ...(item.updated_at ? { updatedAt: item.updated_at } : {}),
    ...(item.closed_at !== undefined ? { closedAt: item.closed_at } : {}),
  };
}

export class GhCliTransport implements GitHubTransport {
  readonly repo?: string;
  readonly hostname: string;
  readonly account?: string;
  readonly apiBaseUrl: string;

  readonly #execGh: GhExecFn;
  readonly #fetchFn: typeof fetch;
  readonly #sleepFn: (ms: number) => Promise<void>;
  readonly #nowFn: () => number;
  readonly #maxRetries: number;
  readonly #baseBackoffMs: number;
  readonly #maxBackoffMs: number;
  readonly #preemptiveRateLimitWait: boolean;

  /** Memory-only token store keyed by `${hostname}:${login}`. Never persisted. */
  readonly #tokens = new Map<string, string>();
  readonly #rateLimits = new Map<string, RateLimitInfo>();

  constructor(options: GhCliTransportOptions = {}) {
    this.repo = options.repo;
    this.hostname = options.hostname ?? DEFAULT_GITHUB_HOSTNAME;
    this.account = options.account;
    this.apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_GITHUB_API_BASE_URL).replace(/\/+$/, "");
    this.#execGh = options.execGh ?? defaultExecGh;
    this.#fetchFn = options.fetchFn ?? fetch;
    this.#sleepFn = options.sleepFn ?? defaultSleep;
    this.#nowFn = options.nowFn ?? Date.now;
    this.#maxRetries = options.maxRetries ?? 3;
    this.#baseBackoffMs = options.baseBackoffMs ?? 1000;
    this.#maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.#preemptiveRateLimitWait = options.preemptiveRateLimitWait ?? true;
  }

  /** Safe JSON representation that never exposes in-memory tokens. */
  toJSON(): Record<string, unknown> {
    return {
      hostname: this.hostname,
      repo: this.repo ?? null,
      account: this.account ?? null,
      apiBaseUrl: this.apiBaseUrl,
      cachedTokenAccounts: this.#tokens.size,
    };
  }

  [Symbol.for("nodejs.util.inspect.custom")](): Record<string, unknown> {
    return this.toJSON();
  }

  /** Clear all in-memory tokens. */
  clearTokens(): void {
    this.#tokens.clear();
  }

  /** Inspect latest rate-limit state recorded for an account (never contains tokens). */
  getRateLimitState(account: string, hostname: string = this.hostname): RateLimitInfo | undefined {
    return this.#rateLimits.get(`${hostname}:${account}`);
  }

  /**
   * Enumerate authenticated GitHub accounts using `gh auth status`.
   */
  async discoverAccounts(hostnameFilter?: string): Promise<readonly GhAuthAccount[]> {
    const result = await this.#execGh(["auth", "status"]);
    const combined = [result.stdout, result.stderr].filter(Boolean).join("\n");
    const parsed = parseGhAuthStatus(combined, this.hostname);
    if (result.exitCode !== 0 && parsed.length === 0) {
      if (/not logged into any/i.test(combined)) {
        return [];
      }
      throw new Error(this.#redact(`gh auth status failed: ${combined.trim() || `exit ${result.exitCode}`}`));
    }
    if (hostnameFilter) {
      const target = hostnameFilter.toLowerCase();
      return parsed.filter((a) => a.hostname.toLowerCase() === target);
    }
    return parsed;
  }

  /**
   * Retrieve a per-account token via `gh auth token --hostname <host> --user <login>`.
   * Held in memory ONLY — never persisted to disk, logs, SQLite, or task records.
   */
  async getToken(
    login: string,
    hostname: string = this.hostname,
    options: { forceRefresh?: boolean } = {}
  ): Promise<string> {
    const cacheKey = `${hostname}:${login}`;
    if (!options.forceRefresh) {
      const cached = this.#tokens.get(cacheKey);
      if (cached) return cached;
    }

    const result = await this.#execGh([
      "auth",
      "token",
      "--hostname",
      hostname,
      "--user",
      login,
    ]);
    if (result.exitCode !== 0) {
      const errText = this.#redact(result.stderr.trim() || `exit ${result.exitCode}`);
      throw new Error(`gh auth token failed for ${login}@${hostname}: ${errText}`);
    }
    const token = result.stdout.trim();
    if (!token) {
      throw new Error(`gh auth token returned empty token for ${login}@${hostname}`);
    }
    this.#tokens.set(cacheKey, token);
    return token;
  }

  /**
   * Poll assigned issues for a specific authenticated `gh` account.
   */
  async listAssignedIssues(options: ListAssignedIssuesOptions): Promise<ListAssignedIssuesResult> {
    const hostname = options.hostname ?? this.hostname;
    const perPage = Math.min(Math.max(options.perPage ?? 100, 1), 100);
    const maxPages = Math.max(options.maxPages ?? 50, 1);
    const state = options.state ?? "open";
    const fallbackRepo = options.repo ? parseRepoSlug(options.repo) : undefined;

    const params = new URLSearchParams({
      filter: "assigned",
      state,
      sort: "updated",
      direction: "asc",
      per_page: String(perPage),
    });
    if (options.since) {
      params.set("since", options.since);
    }
    if (options.labels && options.labels.length > 0) {
      params.set("labels", options.labels.join(","));
    }

    let nextUrl: string | null = fallbackRepo
      ? `${this.apiBaseUrl}/repos/${fallbackRepo.owner}/${fallbackRepo.repo}/issues?${new URLSearchParams({
          assignee: options.account,
          state,
          sort: "updated",
          direction: "asc",
          per_page: String(perPage),
          ...(options.since ? { since: options.since } : {}),
          ...(options.labels && options.labels.length > 0 ? { labels: options.labels.join(",") } : {}),
        }).toString()}`
      : `${this.apiBaseUrl}/issues?${params.toString()}`;

    const collected: GhCliIssueRecord[] = [];
    let pagesFetched = 0;

    while (nextUrl && pagesFetched < maxPages) {
      const response = await this.#requestWithRateLimit(options.account, hostname, nextUrl, {
        method: "GET",
      });
      const payload = (await response.json()) as GitHubApiIssue[];
      pagesFetched += 1;

      if (Array.isArray(payload)) {
        for (const item of payload) {
          if (!options.includePullRequests && item.pull_request !== undefined) {
            continue;
          }
          collected.push(mapApiIssueToRecord(item, options.account, fallbackRepo));
        }
      }

      nextUrl = parseLinkNext(response.headers.get("link"));
    }

    return {
      account: options.account,
      issues: collected,
      rateLimit: this.getRateLimitState(options.account, hostname),
      pagesFetched,
    };
  }

  // ---- GitHubTransport interface (single-repo) ----

  async listIssues(query: { labels?: readonly string[] }): Promise<readonly GitHubIssue[]> {
    const { owner, repo } = this.#requireRepo();
    const account = await this.#resolveDefaultAccount();
    const params = new URLSearchParams({ state: "all", per_page: "100" });
    if (query.labels && query.labels.length > 0) {
      params.set("labels", query.labels.join(","));
    }

    const collected: GitHubIssue[] = [];
    let nextUrl: string | null = `${this.apiBaseUrl}/repos/${owner}/${repo}/issues?${params.toString()}`;
    let pages = 0;

    while (nextUrl && pages < 50) {
      const res = await this.#requestWithRateLimit(account, this.hostname, nextUrl, { method: "GET" });
      const items = (await res.json()) as GitHubApiIssue[];
      pages += 1;
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item.pull_request !== undefined) continue;
          collected.push(mapApiIssueToGitHubIssue(item));
        }
      }
      nextUrl = parseLinkNext(res.headers.get("link"));
    }
    return collected;
  }

  async getIssue(issueNumber: number): Promise<GithubIssueOrNull> {
    const { owner, repo } = this.#requireRepo();
    const account = await this.#resolveDefaultAccount();
    const url = `${this.apiBaseUrl}/repos/${owner}/${repo}/issues/${issueNumber}`;
    try {
      const res = await this.#requestWithRateLimit(account, this.hostname, url, {
        method: "GET",
        allowNotFound: true,
      });
      if (res.status === 404) {
        return { issueNumber: null };
      }
      const data = (await res.json()) as GitHubApiIssue;
      return mapApiIssueToGitHubIssue(data);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes("404")) return { issueNumber: null };
      throw err;
    }
  }

  async createIssue(input: GitHubCreateIssueInput): Promise<GitHubIssue> {
    const { owner, repo } = this.#requireRepo();
    const account = await this.#resolveDefaultAccount();
    const url = `${this.apiBaseUrl}/repos/${owner}/${repo}/issues`;
    const bodyPayload: Record<string, unknown> = {
      title: input.title,
      body: input.body,
    };
    if (input.labels) bodyPayload.labels = [...input.labels];
    if (input.milestone !== undefined) bodyPayload.milestone = input.milestone;

    const res = await this.#requestWithRateLimit(account, this.hostname, url, {
      method: "POST",
      body: JSON.stringify(bodyPayload),
    });
    const data = (await res.json()) as GitHubApiIssue;
    return mapApiIssueToGitHubIssue(data);
  }

  async updateIssue(issueNumber: number, input: GitHubUpdateIssueInput): Promise<GitHubIssue> {
    const { owner, repo } = this.#requireRepo();
    const account = await this.#resolveDefaultAccount();
    const url = `${this.apiBaseUrl}/repos/${owner}/${repo}/issues/${issueNumber}`;
    const bodyPayload: Record<string, unknown> = {};
    if (input.title !== undefined) bodyPayload.title = input.title;
    if (input.body !== undefined) bodyPayload.body = input.body;
    if (input.labels !== undefined) bodyPayload.labels = [...input.labels];
    if (input.state !== undefined) bodyPayload.state = input.state;

    const res = await this.#requestWithRateLimit(account, this.hostname, url, {
      method: "PATCH",
      body: JSON.stringify(bodyPayload),
    });
    const data = (await res.json()) as GitHubApiIssue;
    return mapApiIssueToGitHubIssue(data);
  }

  async addComment(issueNumber: number, body: string): Promise<void> {
    const { owner, repo } = this.#requireRepo();
    const account = await this.#resolveDefaultAccount();
    const url = `${this.apiBaseUrl}/repos/${owner}/${repo}/issues/${issueNumber}/comments`;
    await this.#requestWithRateLimit(account, this.hostname, url, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  }

  // ---- Internal helpers ----

  #requireRepo(): { owner: string; repo: string } {
    if (!this.repo) {
      throw new Error("GhCliTransport requires `repo` (owner/repo) for single-repo GitHubTransport methods");
    }
    return parseRepoSlug(this.repo);
  }

  async #resolveDefaultAccount(): Promise<string> {
    if (this.account) return this.account;
    const accounts = await this.discoverAccounts(this.hostname);
    const active = accounts.find((a) => a.active) ?? accounts[0];
    if (!active) {
      throw new Error(`No authenticated gh account found for ${this.hostname}`);
    }
    return active.login;
  }

  #redact(text: string, extraSecrets: readonly string[] = []): string {
    const secrets = [...this.#tokens.values(), ...extraSecrets];
    return redactSensitiveText(text, secrets).text;
  }

  #recordRateLimit(accountKey: string, headers: Headers, nowMs: number): RateLimitInfo {
    const limit = parseHeaderNumber(headers, "x-ratelimit-limit");
    const remaining = parseHeaderNumber(headers, "x-ratelimit-remaining");
    const resetSec = parseHeaderNumber(headers, "x-ratelimit-reset");
    const resetAtMs = resetSec !== undefined ? resetSec * 1000 : undefined;
    const retryAfterMs = parseRetryAfterMs(headers, nowMs);
    const exhausted = remaining === 0 || retryAfterMs !== undefined;
    const info: RateLimitInfo = {
      ...(limit !== undefined ? { limit } : {}),
      ...(remaining !== undefined ? { remaining } : {}),
      ...(resetAtMs !== undefined ? { resetAtMs } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      exhausted,
      updatedAtMs: nowMs,
    };
    if (
      limit !== undefined ||
      remaining !== undefined ||
      resetAtMs !== undefined ||
      retryAfterMs !== undefined
    ) {
      this.#rateLimits.set(accountKey, info);
    }
    return info;
  }

  async #requestWithRateLimit(
    account: string,
    hostname: string,
    url: string,
    init: { method: string; body?: string; allowNotFound?: boolean }
  ): Promise<Response> {
    const accountKey = `${hostname}:${account}`;

    for (let attempt = 0; attempt <= this.#maxRetries; attempt++) {
      const now = this.#nowFn();
      if (this.#preemptiveRateLimitWait) {
        const cachedRate = this.#rateLimits.get(accountKey);
        if (cachedRate && cachedRate.remaining === 0 && cachedRate.resetAtMs && cachedRate.resetAtMs > now) {
          const waitMs = Math.min(cachedRate.resetAtMs - now, this.#maxBackoffMs);
          if (waitMs > 0) {
            await this.#sleepFn(waitMs);
          }
        }
      }

      const token = await this.getToken(account, hostname);
      const res = await this.#fetchFn(url, {
        method: init.method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(init.body ? { body: init.body } : {}),
      });

      const rateInfo = this.#recordRateLimit(accountKey, res.headers, this.#nowFn());

      if (res.status === 401) {
        this.#tokens.delete(accountKey);
        const rawText = await res.text().catch(() => "");
        throw new Error(this.#redact(`GitHub API 401 Unauthorized for ${account}: ${rawText}`, [token]));
      }

      if (res.status === 404 && init.allowNotFound) {
        return res;
      }

      const isRateLimited =
        res.status === 429 ||
        (res.status === 403 &&
          (rateInfo.remaining === 0 || rateInfo.retryAfterMs !== undefined));

      let errorBodyText = "";
      if (!res.ok) {
        errorBodyText = await res.text().catch(() => "");
      }
      const secondaryRateLimited =
        res.status === 403 && /rate limit|secondary rate limit|abuse detection/i.test(errorBodyText);

      if ((isRateLimited || secondaryRateLimited) && attempt < this.#maxRetries) {
        const currentNow = this.#nowFn();
        let delayMs: number;
        if (rateInfo.retryAfterMs !== undefined) {
          delayMs = rateInfo.retryAfterMs;
        } else if (rateInfo.resetAtMs !== undefined && rateInfo.resetAtMs > currentNow) {
          delayMs = rateInfo.resetAtMs - currentNow;
        } else {
          delayMs = this.#baseBackoffMs * 2 ** attempt;
        }
        const boundedDelay = Math.min(Math.max(delayMs, 0), this.#maxBackoffMs);
        await this.#sleepFn(boundedDelay);
        continue;
      }

      if (!res.ok) {
        throw new Error(
          this.#redact(
            `GitHub API ${res.status} ${res.statusText} (${init.method} ${url}): ${errorBodyText}`,
            [token]
          )
        );
      }

      return res;
    }

    throw new Error(`GitHub API rate limit retry budget exhausted for ${account}`);
  }
}
