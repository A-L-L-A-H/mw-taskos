/**
 * GitHub Adapter barrel exports.
 */

export * from "./types.js";
export { splitManagedBlock, extractManagedHash } from "./managed-block.js";
export { computeManagedContentHash } from "./content-hash.js";
export {
  renderPlanTrackingBody,
  renderWaveBody,
  renderTaskBody,
  renderTaskChecklist,
} from "./render.js";
export { planGitHubOperations } from "./operations.js";
export { applyGitHubOperations } from "./apply.js";
export { canCloseIssue } from "./delivery-close.js";
export { parseGitHubIssueToIntakeDraft } from "./intake.js";

export {
  DEFAULT_GITHUB_HOSTNAME,
  DEFAULT_GITHUB_API_BASE_URL,
  GhCliTransport,
  parseGhAuthStatus,
  parseRepoSlug,
  type GhAuthAccount,
  type GhExecResult,
  type GhExecFn,
  type RateLimitInfo,
  type GitHubApiLabel,
  type GitHubApiUser,
  type GitHubApiRepository,
  type GitHubApiIssue,
  type GhCliIssueRecord,
  type ListAssignedIssuesOptions,
  type ListAssignedIssuesResult,
  type GhCliTransportOptions,
} from "./gh-cli-transport.js";

export {
  buildGitHubIssueUrn,
  parseGitHubIssueUrn,
  buildIssueDedupeKey,
  mapRawIssue,
  mergeIssuesAcrossAccounts,
  mapMergedIssueToPlanTaskIR,
  mapIssueToIntakeDraft,
  type MappedGitHubIssue,
  type MergedGitHubIssue,
} from "./issue-mapper.js";

export {
  InMemoryPollCursorStore,
  evaluateAutoCloseDrift,
  IssuePoller,
  type AutoClosePolicy,
  type GhCliIssueTransportLike,
  type PollCursorStore,
  type KnownTrackedTask,
  type DriftKind,
  type DriftFlag,
  type PollAccountError,
  type IssuePollerOptions,
  type PollRunOptions,
  type PollResult,
} from "./issue-poller.js";
