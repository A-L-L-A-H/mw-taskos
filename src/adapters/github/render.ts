import { MANAGED_BEGIN, MANAGED_END } from "./types.js";
import type { PlanTaskIR, RenderContext, WaveDefinition, LoadedPlanBundle } from "./types.js";
import { computeManagedContentHash } from "./content-hash.js";

function renderTaskChecklist(tasks: readonly PlanTaskIR[], sourceBaseUrl?: string): string {
  const lines: string[] = [];
  for (const task of tasks) {
    const status =
      task.lifecycle.status === "done" || task.lifecycle.status === "skipped"
        ? "[x]"
        : "[ ]";
    const commitSha = (task.projections as Record<string, unknown>).commit_sha as string | undefined;
    const evidenceRef = (task.projections as Record<string, unknown>).evidence_ref as string | undefined;
    const sha = commitSha ? ` (\`${commitSha.slice(0, 7)}\`` : "";
    const proof = evidenceRef ? ` · proof \`${evidenceRef}\`` : "";
    const close = commitSha ? ")" : "";
    lines.push(`- ${status} **${task.code}** — ${task.title}${sha}${proof}${close}`);
  }
  return lines.join("\n");
}

function markerOf(repoId: string, key: string): string {
  return `<!-- moonwitness-task: ${repoId}:${key} -->`;
}

function bodyWithHash(marker: string, content: string, hash: string): string {
  return [
    marker,
    MANAGED_BEGIN,
    "",
    content,
    "",
    `<!-- moonwitness-hash: ${hash} -->`,
    MANAGED_END,
  ].join("\n");
}

function taskLabels(waveId: string): readonly string[] {
  return ["plan-taskos", "roadmap", `wave:${waveId}`];
}

export function renderPlanTrackingBody(
  bundle: LoadedPlanBundle,
  context: RenderContext
): string {
  const marker = markerOf(context.repoId, bundle.manifest.plan_id);
  const lines: string[] = [`Plan: ${bundle.manifest.plan_id}`];
  lines.push(`Title: ${bundle.manifest.title}`);
  for (const wave of bundle.waves) {
    lines.push(`## ${wave.wave_id} — ${wave.title}`);
    lines.push(renderTaskChecklist(wave.tasks, context.sourceBaseUrl));
  }
  const content = lines.join("\n");
  const hash = computeManagedContentHash({ body: content, labels: ["plan-taskos", "roadmap"] });
  return bodyWithHash(marker, content, hash);
}

export function renderWaveBody(
  wave: WaveDefinition,
  bundle: LoadedPlanBundle,
  context: RenderContext
): string {
  const key = `${bundle.manifest.plan_id}:${wave.wave_id}`;
  const marker = markerOf(context.repoId, key);
  const checklist = renderTaskChecklist(wave.tasks, context.sourceBaseUrl);
  const doneCount = wave.tasks.filter(
    (t: PlanTaskIR) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped"
  ).length;
  const header = [
    `Task: ${wave.title}`,
    `Plan: ${bundle.manifest.plan_id}`,
    `Wave: ${wave.wave_id}`,
    `Progress: ${doneCount}/${wave.tasks.length}`,
  ].join("\n");
  const content = `${header}\n\n${checklist}`;
  const hash = computeManagedContentHash({ body: content, labels: taskLabels(wave.wave_id) });
  return bodyWithHash(marker, content, hash);
}

export function renderTaskBody(
  task: PlanTaskIR,
  wave: WaveDefinition,
  bundle: LoadedPlanBundle,
  context: RenderContext
): string {
  const key = task.projections.taskos_code ?? task.code;
  const marker = markerOf(context.repoId, key);
  const header = [
    `Task: ${task.code}`,
    `Title: ${task.title}`,
    `Plan: ${bundle.manifest.plan_id}`,
    `Wave: ${wave.wave_id}`,
    `Depends: ${task.graph.depends_on.join(", ") || "none"}`,
    `Owner files: ${task.governance.owner_files.join(", ")}`,
  ].join("\n");
  const acceptance = task.verification.acceptance_criteria.map((c: string) => `- ${c}`).join("\n");
  const verify = task.verification.commands.map((c: { cmd: string }) => `- \`${c.cmd}\``).join("\n");
  const content = `${header}\n\n## Acceptance\n\n${acceptance}\n\n## Verify\n\n${verify}`;
  const hash = computeManagedContentHash({ body: content, labels: taskLabels(wave.wave_id) });
  return bodyWithHash(marker, content, hash);
}

export { renderTaskChecklist, taskLabels, markerOf };