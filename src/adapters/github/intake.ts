import type { GitHubIssue, IntakeDraft } from "./types.js";
import { splitManagedBlock } from "./managed-block.js";

/**
 * Convert a human GitHub Issue into a clean backlog PlanTaskIR seed with
 * `projections.github.issue_number` linkage.
 */
export function parseGitHubIssueToIntakeDraft(
  issue: GitHubIssue,
  planId: string,
  repoIdentity: { org: string; name: string }
): IntakeDraft {
  const { managed, human } = splitManagedBlock(issue.body);
  // The marker is placed BEFORE the managed block in the issue body, so search full body
  const markerMatch = issue.body.match(/<!-- moonwitness-task: .+:([\w/-]+) -->/);
  const code = markerMatch?.[1] ?? `GH-${issue.issueNumber}`;
  // Strip any moonwitness-task marker from human body (it belongs to the managed header)
  const bodyWithoutMarker = human.replace(/<!-- moonwitness-task: .+ -->\n?/g, "").trim();
  // Extract Title: from managed block (Task: line alone is not a title)
  const titleFromManaged = managed?.match(/^Title: (.+)$/m)?.[1];

  return {
    code,
    urn: `urn:mw:work:${repoIdentity.org}/${repoIdentity.name}:${planId}:intake/${code}`,
    title: titleFromManaged ?? issue.title,
    status: "backlog",
    githubIssueNumber: issue.issueNumber,
    body: bodyWithoutMarker,
  };
}