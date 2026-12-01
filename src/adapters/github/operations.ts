import type { PlanGitHubOpsInput, GitHubIssueOp, GitHubIssue } from "./types.js";
import { splitManagedBlock, extractManagedHash } from "./managed-block.js";
import { renderPlanTrackingBody, renderWaveBody, renderTaskBody } from "./render.js";

function findByMarker(marker: string, remote: readonly GitHubIssue[]): GitHubIssue | undefined {
  return remote.find((i) => i.body.includes(marker));
}

function findDuplicates(marker: string, remote: readonly GitHubIssue[]): GitHubIssue[] {
  return remote.filter((i) => i.body.includes(marker));
}

function buildOp(
  key: string,
  marker: string,
  existing: GitHubIssue | undefined,
  body: string,
  title: string,
  labels: readonly string[],
  allRemote: readonly GitHubIssue[]
): GitHubIssueOp {
  if (!existing) {
    return { operation: "create", key, marker, title, body, labels };
  }

  const duplicates = findDuplicates(marker, allRemote);
  if (duplicates.length > 1) {
    return {
      operation: "conflict",
      key,
      marker,
      issueNumber: existing.issueNumber,
      reason: `duplicate managed marker on issues ${duplicates.map((d) => `#${d.issueNumber}`).join(", ")}`,
    };
  }

  const { managed } = splitManagedBlock(existing.body);
  const remoteHash = extractManagedHash(managed);
  const localManagedHash = extractManagedHash(body) ?? "";

  if (remoteHash === localManagedHash) {
    return { operation: "noop", key, marker, issueNumber: existing.issueNumber };
  }

  if (existing.state === "closed") {
    return {
      operation: "needs-triage",
      key,
      marker,
      issueNumber: existing.issueNumber,
      reason: "issue was closed manually while managed content drifted",
    };
  }

  const { human } = splitManagedBlock(existing.body);
  const preserve = human ? `## Catatan maintainer\n\n${human}` : "## Catatan maintainer";

  return {
    operation: "update",
    key,
    marker,
    issueNumber: existing.issueNumber,
    title,
    body: `${marker}\n${body.slice(marker.length + 1)}\n\n${preserve}`,
    labels,
  };
}

export function planGitHubOperations(input: PlanGitHubOpsInput): GitHubIssueOp[] {
  const { bundle, context } = input;
  const remote = input.remoteIssues ?? [];
  const ops: GitHubIssueOp[] = [];

  if (context.foldMode === "plan") {
    const key = bundle.manifest.plan_id;
    const marker = `<!-- moonwitness-task: ${context.repoId}:${key} -->`;
    const existing = findByMarker(marker, remote);
    const body = renderPlanTrackingBody(bundle, context);
    ops.push(buildOp(key, marker, existing, body, bundle.manifest.title, ["plan-taskos", "roadmap"], remote));
    return ops;
  }

  if (context.foldMode === "wave") {
    for (const wave of bundle.waves) {
      const key = `${bundle.manifest.plan_id}:${wave.wave_id}`;
      const marker = `<!-- moonwitness-task: ${context.repoId}:${key} -->`;
      const existing = findByMarker(marker, remote);
      const body = renderWaveBody(wave, bundle, context);
      const labels = ["plan-taskos", "roadmap", `wave:${wave.wave_id}`];
      ops.push(buildOp(key, marker, existing, body, `${wave.wave_id}: ${wave.title}`, labels, remote));
    }
    return ops;
  }

  // foldMode === 'task': 1:1 issue per task
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      const key = task.projections.taskos_code ?? task.code;
      const marker = `<!-- moonwitness-task: ${context.repoId}:${key} -->`;
      const existing = findByMarker(marker, remote);
      const body = renderTaskBody(task, wave, bundle, context);
      const labels = ["plan-taskos", "roadmap", `wave:${wave.wave_id}`];
      ops.push(buildOp(key, marker, existing, body, `${task.code}: ${task.title}`, labels, remote));
    }
  }

  return ops;
}