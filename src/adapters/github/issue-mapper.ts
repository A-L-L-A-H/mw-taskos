/**
 * GitHub Issue Mapper:
 * - Stable URN: `urn:mw:work:<owner>/<repo>:github:<number>`
 * - Per-account dedupe key: `<account>:<owner>/<repo>#<number>`
 * - Cross-account duplicate merging (unifying accounts, dedupeKeys, assignees, labels)
 * - Mapping into `PlanTaskIR` and `IntakeDraft` without secret exposure
 */

import { redactSensitiveText } from "../../core/redaction.js";
import type { PlanTaskIR } from "../../core/types.js";
import type { GhCliIssueRecord, GitHubApiIssue } from "./gh-cli-transport.js";
import type { IntakeDraft } from "./types.js";

export interface MappedGitHubIssue {
  readonly urn: string;
  readonly dedupeKey: string;
  readonly account: string;
  readonly owner: string;
  readonly repo: string;
  readonly repoFullName: string;
  readonly issueNumber: number;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
  readonly state: "open" | "closed";
  readonly assignees: readonly string[];
  readonly htmlUrl?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly closedAt?: string | null;
}

export interface MergedGitHubIssue extends MappedGitHubIssue {
  readonly dedupeKeys: readonly string[];
  readonly accounts: readonly string[];
}

const GITHUB_ISSUE_URN_PATTERN = /^urn:mw:work:([^/\s:]+)\/([^/\s:]+):github:(\d+)$/;

/**
 * Build canonical URN for a GitHub issue:
 * `urn:mw:work:<owner>/<repo>:github:<number>`
 */
export function buildGitHubIssueUrn(owner: string, repo: string, issueNumber: number): string {
  const cleanOwner = owner.trim();
  const cleanRepo = repo.trim();
  if (!cleanOwner || cleanOwner.includes("/") || cleanOwner.includes(":")) {
    throw new Error(`Invalid GitHub owner: ${JSON.stringify(owner)}`);
  }
  if (!cleanRepo || cleanRepo.includes("/") || cleanRepo.includes(":")) {
    throw new Error(`Invalid GitHub repo: ${JSON.stringify(repo)}`);
  }
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    throw new Error(`Invalid GitHub issue number: ${JSON.stringify(issueNumber)}`);
  }
  return `urn:mw:work:${cleanOwner}/${cleanRepo}:github:${issueNumber}`;
}

/**
 * Parse `urn:mw:work:<owner>/<repo>:github:<number>` or return `null`.
 */
export function parseGitHubIssueUrn(
  urn: string
): { owner: string; repo: string; issueNumber: number } | null {
  const match = GITHUB_ISSUE_URN_PATTERN.exec(urn.trim());
  if (!match) return null;
  const issueNumber = Number(match[3]);
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) return null;
  return {
    owner: match[1],
    repo: match[2],
    issueNumber,
  };
}

/**
 * Build per-account dedupe key: `<account>:<owner>/<repo>#<number>`
 */
export function buildIssueDedupeKey(
  account: string,
  owner: string,
  repo: string,
  issueNumber: number
): string {
  const cleanAccount = account.trim();
  if (!cleanAccount) {
    throw new Error("Account login must be non-empty for dedupe key");
  }
  return `${cleanAccount}:${owner.trim()}/${repo.trim()}#${issueNumber}`;
}

function extractOwnerRepo(
  raw: GitHubApiIssue | GhCliIssueRecord,
  fallback?: { owner: string; repo: string }
): { owner: string; repo: string } {
  if ("owner" in raw && "repo" in raw && raw.owner && raw.repo) {
    return { owner: raw.owner, repo: raw.repo };
  }
  const api = raw as GitHubApiIssue;
  if (api.repository?.full_name && api.repository.full_name.includes("/")) {
    const [owner, repo] = api.repository.full_name.split("/");
    if (owner && repo) return { owner, repo };
  }
  if (api.repository?.owner?.login && api.repository?.name) {
    return { owner: api.repository.owner.login, repo: api.repository.name };
  }
  if (api.repository_url) {
    const match = /\/repos\/([^/]+)\/([^/]+)$/i.exec(api.repository_url);
    if (match) return { owner: match[1], repo: match[2] };
  }
  if (api.html_url) {
    const match = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/(?:issues|pull)\/\d+/i.exec(api.html_url);
    if (match) return { owner: match[1], repo: match[2] };
  }
  if (fallback) return fallback;
  const num = "issueNumber" in raw ? raw.issueNumber : raw.number;
  throw new Error(`Unable to determine owner/repo for GitHub issue #${num}`);
}

function parseTimestamp(iso?: string): number {
  if (!iso) return -1;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : -1;
}

function uniqueOrdered(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/**
 * Map a raw GitHub REST API issue or `GhCliIssueRecord` into a normalized `MappedGitHubIssue`.
 */
export function mapRawIssue(
  raw: GitHubApiIssue | GhCliIssueRecord,
  account: string,
  fallbackRepo?: { owner: string; repo: string }
): MappedGitHubIssue {
  const { owner, repo } = extractOwnerRepo(raw, fallbackRepo);
  const issueNumber = "issueNumber" in raw ? raw.issueNumber : raw.number;
  const urn = buildGitHubIssueUrn(owner, repo, issueNumber);
  const dedupeKey = buildIssueDedupeKey(account, owner, repo, issueNumber);

  const labels =
    "labels" in raw && Array.isArray(raw.labels)
      ? uniqueOrdered(
          raw.labels.map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean)
        )
      : [];

  let assignees: string[];
  if ("assignees" in raw && Array.isArray(raw.assignees) && typeof raw.assignees[0] === "string") {
    assignees = uniqueOrdered(raw.assignees as readonly string[]);
  } else {
    const api = raw as GitHubApiIssue;
    const rawAssignees: string[] = [];
    if (api.assignee?.login) rawAssignees.push(api.assignee.login);
    for (const u of api.assignees ?? []) {
      if (u?.login) rawAssignees.push(u.login);
    }
    assignees = uniqueOrdered(rawAssignees);
  }

  const rawTitle = raw.title ?? "";
  const rawBody = raw.body ?? "";
  const htmlUrl = "htmlUrl" in raw ? raw.htmlUrl : (raw as GitHubApiIssue).html_url;
  const createdAt = "createdAt" in raw ? raw.createdAt : (raw as GitHubApiIssue).created_at;
  const updatedAt = "updatedAt" in raw ? raw.updatedAt : (raw as GitHubApiIssue).updated_at;
  const closedAt = "closedAt" in raw ? raw.closedAt : (raw as GitHubApiIssue).closed_at;

  return {
    urn,
    dedupeKey,
    account,
    owner,
    repo,
    repoFullName: `${owner}/${repo}`,
    issueNumber,
    title: redactSensitiveText(rawTitle).text,
    body: redactSensitiveText(rawBody).text,
    labels,
    state: raw.state === "closed" ? "closed" : "open",
    assignees,
    ...(htmlUrl ? { htmlUrl } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    ...(closedAt !== undefined ? { closedAt } : {}),
  };
}

/**
 * Deduplicate per-account snapshots (`<account>:<owner>/<repo>#<number>`) and
 * merge cross-account duplicates sharing the same canonical URN
 * (`urn:mw:work:<owner>/<repo>:github:<number>`).
 */
export function mergeIssuesAcrossAccounts(items: readonly MappedGitHubIssue[]): MergedGitHubIssue[] {
  // 1. Per-account dedupe by dedupeKey (keep freshest snapshot)
  const byDedupeKey = new Map<string, MappedGitHubIssue>();
  for (const item of items) {
    const existing = byDedupeKey.get(item.dedupeKey);
    if (!existing || parseTimestamp(item.updatedAt) >= parseTimestamp(existing.updatedAt)) {
      byDedupeKey.set(item.dedupeKey, item);
    }
  }

  // 2. Cross-account merge by case-insensitive canonical URN
  const grouped = new Map<string, MappedGitHubIssue[]>();
  for (const item of byDedupeKey.values()) {
    const canonicalKey = item.urn.toLowerCase();
    const list = grouped.get(canonicalKey);
    if (list) {
      list.push(item);
    } else {
      grouped.set(canonicalKey, [item]);
    }
  }

  const merged: MergedGitHubIssue[] = [];
  for (const copies of grouped.values()) {
    let primary = copies[0];
    for (let i = 1; i < copies.length; i++) {
      if (parseTimestamp(copies[i].updatedAt) > parseTimestamp(primary.updatedAt)) {
        primary = copies[i];
      }
    }

    const dedupeKeys = uniqueOrdered(copies.map((c) => c.dedupeKey));
    const accounts = uniqueOrdered(copies.map((c) => c.account));
    const assignees = uniqueOrdered(copies.flatMap((c) => c.assignees));
    const labels = uniqueOrdered(copies.flatMap((c) => c.labels));

    merged.push({
      ...primary,
      labels,
      assignees,
      dedupeKeys,
      accounts,
    });
  }

  return merged;
}

/**
 * Map a merged GitHub issue into a `PlanTaskIR` record with stable URN and no tokens.
 */
export function mapMergedIssueToPlanTaskIR(issue: MergedGitHubIssue): PlanTaskIR {
  const markerMatch = issue.body.match(/<!-- moonwitness-task: .+:([\w/-]+) -->/);
  const code = markerMatch?.[1] ?? `GH-${issue.issueNumber}`;
  return {
    urn: issue.urn,
    code,
    kind: "task",
    title: issue.title,
    lifecycle: {
      status: issue.state === "closed" ? "done" : "backlog",
      delivery_stage: "local",
      attempts: 0,
    },
    governance: {
      owner_files: [],
    },
    graph: {
      depends_on: [],
    },
    knowledge: {},
    verification: {
      commands: [],
      acceptance_criteria: [],
    },
    projections: {
      taskos_code: code,
      github_issue_number: issue.issueNumber,
      external_ref: issue.dedupeKey,
    },
  };
}

/**
 * Map a merged GitHub issue into an `IntakeDraft` preserving its stable URN.
 */
export function mapIssueToIntakeDraft(issue: MergedGitHubIssue): IntakeDraft {
  const markerMatch = issue.body.match(/<!-- moonwitness-task: .+:([\w/-]+) -->/);
  const code = markerMatch?.[1] ?? `GH-${issue.issueNumber}`;
  const cleanBody = issue.body.replace(/<!-- moonwitness-task: .+ -->\n?/g, "").trim();
  return {
    code,
    urn: issue.urn,
    title: issue.title,
    status: "backlog",
    githubIssueNumber: issue.issueNumber,
    body: cleanBody,
  };
}
