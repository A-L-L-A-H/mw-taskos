/**
 * Multi-account GitHub Issue Poller:
 * - Discovers all authenticated `gh` accounts
 * - Polls assigned open issues per account with incremental `since` cursors
 * - Deduplicates per account (`<account>:<owner>/<repo>#<number>`) and merges
 *   cross-account duplicates under `urn:mw:work:<owner>/<repo>:github:<number>`
 * - Enforces `report-only` auto-close policy (flags drift without auto-closing)
 */

import { redactSensitiveText } from "../../core/redaction.js";
import type { DeliveryStage, PlanTaskIR, WorkStatus } from "../../core/types.js";
import type {
  GhAuthAccount,
  ListAssignedIssuesOptions,
  ListAssignedIssuesResult,
  RateLimitInfo,
} from "./gh-cli-transport.js";
import {
  mapMergedIssueToPlanTaskIR,
  mapRawIssue,
  mergeIssuesAcrossAccounts,
  parseGitHubIssueUrn,
  type MappedGitHubIssue,
  type MergedGitHubIssue,
} from "./issue-mapper.js";

export type AutoClosePolicy = "report-only";

export interface GhCliIssueTransportLike {
  discoverAccounts(hostnameFilter?: string): Promise<readonly GhAuthAccount[]>;
  listAssignedIssues(options: ListAssignedIssuesOptions): Promise<ListAssignedIssuesResult>;
}

export interface PollCursorStore {
  getCursor(account: string): string | undefined;
  setCursor(account: string, since: string): void;
  getAllCursors(): Readonly<Record<string, string>>;
}

export class InMemoryPollCursorStore implements PollCursorStore {
  readonly #cursors = new Map<string, string>();

  constructor(initial?: Readonly<Record<string, string>>) {
    if (initial) {
      for (const [account, since] of Object.entries(initial)) {
        if (since) this.#cursors.set(account, since);
      }
    }
  }

  getCursor(account: string): string | undefined {
    return this.#cursors.get(account);
  }

  setCursor(account: string, since: string): void {
    this.#cursors.set(account, since);
  }

  getAllCursors(): Readonly<Record<string, string>> {
    return Object.fromEntries(this.#cursors.entries());
  }
}

export interface KnownTrackedTask {
  readonly urn: string;
  readonly status: WorkStatus | string;
  readonly deliveryStage?: DeliveryStage | string;
  readonly title?: string;
  readonly githubIssueNumber?: number;
  readonly owner?: string;
  readonly repo?: string;
}

export type DriftKind =
  | "local-done-remote-open"
  | "remote-closed-local-open"
  | "missing-from-assigned-open"
  | "title-mismatch";

export interface DriftFlag {
  readonly urn: string;
  readonly owner: string;
  readonly repo: string;
  readonly issueNumber: number;
  readonly kind: DriftKind;
  readonly localStatus: string;
  readonly remoteState: "open" | "closed" | "missing";
  readonly policy: AutoClosePolicy;
  readonly autoClosed: false;
  readonly message: string;
}

export interface PollAccountError {
  readonly account: string;
  readonly error: string;
}

export interface IssuePollerOptions {
  readonly transport: GhCliIssueTransportLike;
  readonly cursorStore?: PollCursorStore;
  readonly autoClosePolicy?: AutoClosePolicy;
  readonly hostname?: string;
  readonly repo?: string;
  readonly labels?: readonly string[];
  readonly accounts?: readonly string[];
  readonly nowFn?: () => Date;
}

export interface PollRunOptions {
  readonly knownTasks?: readonly KnownTrackedTask[];
  readonly since?: string;
  readonly sinceByAccount?: Readonly<Record<string, string>>;
  readonly state?: "open" | "closed" | "all";
  readonly labels?: readonly string[];
  readonly repo?: string;
  readonly accounts?: readonly string[];
}

export interface PollResult {
  readonly accountsPolled: readonly string[];
  readonly issues: readonly MergedGitHubIssue[];
  readonly tasks: readonly PlanTaskIR[];
  readonly drifts: readonly DriftFlag[];
  readonly cursors: Readonly<Record<string, string>>;
  readonly rateLimits: Readonly<Record<string, RateLimitInfo>>;
  readonly errors: readonly PollAccountError[];
  readonly autoClosePolicy: AutoClosePolicy;
  readonly polledAt: string;
}

function isLocalClosedStatus(status: string): boolean {
  return status === "done" || status === "cancelled" || status === "skipped";
}

function resolveTrackedIssueRef(
  task: KnownTrackedTask
): { owner: string; repo: string; issueNumber: number } | null {
  const fromUrn = parseGitHubIssueUrn(task.urn);
  if (fromUrn) return fromUrn;
  if (task.owner && task.repo && task.githubIssueNumber && task.githubIssueNumber > 0) {
    return {
      owner: task.owner,
      repo: task.repo,
      issueNumber: task.githubIssueNumber,
    };
  }
  return null;
}

/**
 * Evaluate state drift between polled remote GitHub issues and local tracked tasks.
 * Under `report-only`, drift is always flagged with `autoClosed: false` and zero mutations.
 */
export function evaluateAutoCloseDrift(input: {
  readonly polledIssues: readonly MergedGitHubIssue[];
  readonly knownTasks: readonly KnownTrackedTask[];
  readonly isIncremental: boolean;
  readonly policy?: AutoClosePolicy;
}): DriftFlag[] {
  const policy: AutoClosePolicy = input.policy ?? "report-only";
  const byUrn = new Map<string, MergedGitHubIssue>();
  for (const issue of input.polledIssues) {
    byUrn.set(issue.urn.toLowerCase(), issue);
  }

  const drifts: DriftFlag[] = [];
  for (const task of input.knownTasks) {
    const ref = resolveTrackedIssueRef(task);
    if (!ref) continue;

    const matched = byUrn.get(task.urn.toLowerCase());
    const localClosed = isLocalClosedStatus(task.status);

    if (matched) {
      if (localClosed && matched.state === "open") {
        drifts.push({
          urn: matched.urn,
          owner: matched.owner,
          repo: matched.repo,
          issueNumber: matched.issueNumber,
          kind: "local-done-remote-open",
          localStatus: task.status,
          remoteState: "open",
          policy,
          autoClosed: false,
          message:
            `Local task ${matched.urn} is '${task.status}' while GitHub issue ` +
            `${matched.owner}/${matched.repo}#${matched.issueNumber} remains open (report-only; not auto-closed)`,
        });
      } else if (!localClosed && matched.state === "closed") {
        drifts.push({
          urn: matched.urn,
          owner: matched.owner,
          repo: matched.repo,
          issueNumber: matched.issueNumber,
          kind: "remote-closed-local-open",
          localStatus: task.status,
          remoteState: "closed",
          policy,
          autoClosed: false,
          message:
            `GitHub issue ${matched.owner}/${matched.repo}#${matched.issueNumber} is closed ` +
            `while local task ${matched.urn} is '${task.status}' (report-only; not auto-closed)`,
        });
      } else if (task.title && task.title !== matched.title) {
        drifts.push({
          urn: matched.urn,
          owner: matched.owner,
          repo: matched.repo,
          issueNumber: matched.issueNumber,
          kind: "title-mismatch",
          localStatus: task.status,
          remoteState: matched.state,
          policy,
          autoClosed: false,
          message:
            `Title drift for ${matched.owner}/${matched.repo}#${matched.issueNumber} ` +
            `(report-only; not auto-modified)`,
        });
      }
    } else if (!input.isIncremental && !localClosed) {
      drifts.push({
        urn: task.urn,
        owner: ref.owner,
        repo: ref.repo,
        issueNumber: ref.issueNumber,
        kind: "missing-from-assigned-open",
        localStatus: task.status,
        remoteState: "missing",
        policy,
        autoClosed: false,
        message:
          `Tracked open issue ${ref.owner}/${ref.repo}#${ref.issueNumber} (${task.urn}) ` +
          `was absent from full assigned-open poll (report-only; not auto-closed)`,
      });
    }
  }

  return drifts;
}

function computeNextCursor(
  issues: readonly MappedGitHubIssue[],
  previousCursor: string | undefined,
  fallbackNowIso: string
): string {
  let maxMs = previousCursor ? Date.parse(previousCursor) : -1;
  let maxIso = previousCursor;
  if (!Number.isFinite(maxMs)) maxMs = -1;

  for (const issue of issues) {
    if (!issue.updatedAt) continue;
    const ms = Date.parse(issue.updatedAt);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
      maxIso = issue.updatedAt;
    }
  }

  return maxIso ?? fallbackNowIso;
}

export class IssuePoller {
  readonly #transport: GhCliIssueTransportLike;
  readonly #cursorStore: PollCursorStore;
  readonly #autoClosePolicy: AutoClosePolicy;
  readonly #hostname?: string;
  readonly #repo?: string;
  readonly #labels?: readonly string[];
  readonly #accounts?: readonly string[];
  readonly #nowFn: () => Date;

  constructor(options: IssuePollerOptions) {
    this.#transport = options.transport;
    this.#cursorStore = options.cursorStore ?? new InMemoryPollCursorStore();
    this.#autoClosePolicy = options.autoClosePolicy ?? "report-only";
    this.#hostname = options.hostname;
    this.#repo = options.repo;
    this.#labels = options.labels;
    this.#accounts = options.accounts;
    this.#nowFn = options.nowFn ?? (() => new Date());
  }

  getCursorStore(): PollCursorStore {
    return this.#cursorStore;
  }

  async poll(runOptions: PollRunOptions = {}): Promise<PollResult> {
    const polledAtDate = this.#nowFn();
    const polledAt = polledAtDate.toISOString();

    let accountLogins: string[];
    const explicitAccounts = runOptions.accounts ?? this.#accounts;
    if (explicitAccounts && explicitAccounts.length > 0) {
      accountLogins = [...new Set(explicitAccounts)];
    } else {
      const discovered = await this.#transport.discoverAccounts(this.#hostname);
      accountLogins = [...new Set(discovered.map((a) => a.login))];
    }

    const collectedMapped: MappedGitHubIssue[] = [];
    const rateLimits: Record<string, RateLimitInfo> = {};
    const errors: PollAccountError[] = [];
    const accountsPolled: string[] = [];
    let anyIncremental = false;

    const repoFilter = runOptions.repo ?? this.#repo;
    const labelFilter = runOptions.labels ?? this.#labels;
    const state = runOptions.state ?? "open";

    for (const account of accountLogins) {
      const since =
        runOptions.sinceByAccount?.[account] ??
        runOptions.since ??
        this.#cursorStore.getCursor(account);
      if (since) {
        anyIncremental = true;
      }

      try {
        const result = await this.#transport.listAssignedIssues({
          account,
          ...(this.#hostname ? { hostname: this.#hostname } : {}),
          ...(since ? { since } : {}),
          state,
          ...(labelFilter ? { labels: labelFilter } : {}),
          ...(repoFilter ? { repo: repoFilter } : {}),
        });

        accountsPolled.push(account);
        if (result.rateLimit) {
          rateLimits[account] = result.rateLimit;
        }

        const mappedForAccount = result.issues.map((raw) => mapRawIssue(raw, account));
        collectedMapped.push(...mappedForAccount);

        const nextCursor = computeNextCursor(mappedForAccount, since, polledAt);
        this.#cursorStore.setCursor(account, nextCursor);
      } catch (err) {
        const msg = redactSensitiveText((err as Error).message ?? String(err)).text;
        errors.push({ account, error: msg });
      }
    }

    const issues = mergeIssuesAcrossAccounts(collectedMapped);
    const tasks = issues.map(mapMergedIssueToPlanTaskIR);

    const isFullCleanPoll =
      state === "open" &&
      !anyIncremental &&
      errors.length === 0 &&
      accountsPolled.length === accountLogins.length;

    const drifts = evaluateAutoCloseDrift({
      polledIssues: issues,
      knownTasks: runOptions.knownTasks ?? [],
      isIncremental: !isFullCleanPoll,
      policy: this.#autoClosePolicy,
    });

    return {
      accountsPolled,
      issues,
      tasks,
      drifts,
      cursors: this.#cursorStore.getAllCursors(),
      rateLimits,
      errors,
      autoClosePolicy: this.#autoClosePolicy,
      polledAt,
    };
  }
}
