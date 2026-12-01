/**
 * T27 — Split-Authority GitHub Issues & Delivery Adapter Types.
 */

import type { PlanTaskIR, GitHubFoldMode, LoadedPlanBundle, WaveDefinition } from "../../core/types.js";

export interface GitHubCreateIssueInput {
  readonly title: string;
  readonly body: string;
  readonly labels?: readonly string[];
  readonly milestone?: string;
}

export interface GitHubUpdateIssueInput {
  readonly title?: string;
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly state?: "open" | "closed";
}

export interface GitHubTransport {
  listIssues(query: { labels?: readonly string[] }): Promise<readonly GitHubIssue[]>;
  getIssue(issueNumber: number): Promise<GithubIssueOrNull>;
  createIssue(input: GitHubCreateIssueInput): Promise<GitHubIssue>;
  updateIssue(issueNumber: number, input: GitHubUpdateIssueInput): Promise<GitHubIssue>;
  addComment(issueNumber: number, body: string): Promise<void>;
}

export interface GithubIssueOrNull {
  readonly issueNumber: number | null;
}

export interface GitHubIssue {
  readonly issueNumber: number;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
  readonly state: "open" | "closed";
}

export type GitHubOperation = "noop" | "create" | "update" | "close" | "conflict" | "needs-triage";

export interface GitHubIssueOp {
  readonly operation: GitHubOperation;
  readonly key: string;
  readonly marker: string;
  readonly issueNumber?: number;
  readonly title?: string;
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly reason?: string;
}

export const MANAGED_BEGIN = "<!-- BEGIN MOONWITNESS MANAGED -->";
export const MANAGED_END = "<!-- END MOONWITNESS MANAGED -->";

export function taskMarker(repoId: string, key: string): string {
  return `<!-- moonwitness-task: ${repoId}:${key} -->`;
}

export interface ManagedState {
  readonly body: string;
  readonly labels: readonly string[];
  readonly milestone?: string;
}

export interface RenderContext {
  readonly repoId: string;
  readonly foldMode: GitHubFoldMode;
  readonly sourceBaseUrl?: string;
}

export interface PlanGitHubOpsInput {
  readonly bundle: LoadedPlanBundle;
  readonly context: RenderContext;
  readonly remoteIssues?: readonly GitHubIssue[];
}

export const MAX_APPLY_BATCH = 5;

export interface ApplyReport {
  readonly applied: number;
  readonly skipped: number;
  readonly conflicts: readonly string[];
  readonly errors: readonly string[];
}

export interface DeliveryClosePolicy {
  readonly requiredDeliveryStage: readonly string[];
}

export const DEFAULT_DELIVERY_CLOSE_POLICY: DeliveryClosePolicy = {
  requiredDeliveryStage: ["in_main", "released", "na"],
};

export interface IntakeDraft {
  readonly code: string;
  readonly urn: string;
  readonly title: string;
  readonly status: "backlog";
  readonly githubIssueNumber: number;
  readonly body: string;
}

export { type PlanTaskIR, type GitHubFoldMode, type LoadedPlanBundle, type WaveDefinition };