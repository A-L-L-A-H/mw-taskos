import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import type {
  LoadedPlanBundle,
  PlanTaskIR,
  WaveDefinition,
  ExecutionPolicy,
  ModelTier,
  RiskTier,
  DocumentNodeIR,
} from "../core/types.js";
import { queryTwoHopContext } from "../brain/knowledge-graph.js";
import { recallPitfallsForPaths } from "../brain/episodic-memory.js";
import { renderMicroBrief } from "./brief-renderer.js";

export interface CognitiveMicroBrief {
  readonly identity: {
    readonly urn: string;
    readonly code: string;
    readonly wave: string;
    readonly modelTier: ModelTier;
    readonly riskTier: RiskTier;
    readonly attempts: number;
    readonly maxAttempts: number;
  };
  readonly scope: {
    readonly ownerFiles: readonly string[];
    readonly readOnlyRefs: readonly string[];
  };
  readonly spec: {
    readonly title: string;
    readonly exactSpecExcerpt: string;
    readonly doNotExcerpt: string;
    readonly acceptanceCriteria: readonly string[];
    readonly verifyCommands: readonly string[];
    readonly commitTemplate: string;
  };
  readonly cognitiveContext: {
    readonly siblingProofs: readonly { code: string; envelopeSha256: string }[];
    readonly matchedInvariants: readonly { id: string; rule: string }[];
    readonly linkedAdrs: readonly { urn: string; title: string }[];
    readonly pitfalls: readonly { summary: string; failurePattern: string; file: string }[];
    readonly evidenceIds: readonly string[];
  };
  readonly renderedMarkdown: string;
  readonly truncated: boolean;
}

/**
 * Compile a cognitive micro-brief for a single task.
 * O(1) bounded output: extracts only the target task + 2-hop context + top-3 pitfalls.
 */
export function compileCognitiveMicroBrief(
  store: BrainStorageDriver,
  bundle: LoadedPlanBundle,
  taskId: string,
  options: { maxChars?: number; repoRoot?: string } = {}
): CognitiveMicroBrief {
  const target = findTargetTask(bundle, taskId);
  const executionPolicy = bundle.manifest.execution_policy;
  const modelTier = target.task.lifecycle.model_tier ?? executionPolicy.default_model_tier;
  const riskTier = target.task.lifecycle.risk_tier ?? "R0";
  const identity = {
    urn: target.task.urn,
    code: target.task.code,
    wave: target.wave.wave_id,
    modelTier,
    riskTier,
    attempts: target.task.lifecycle.attempts,
    maxAttempts: executionPolicy.max_attempts_per_task,
  };
  const scope = {
    ownerFiles: target.task.governance.owner_files,
    readOnlyRefs: target.task.governance.owner_globs ?? [],
  };
  const spec = {
    title: target.task.title,
    exactSpecExcerpt: extractTaskSpec(bundle, target.task.code, target.wave.wave_id, options.repoRoot),
    doNotExcerpt: target.task.governance.do_not?.join("\n") ?? "",
    acceptanceCriteria: target.task.verification.acceptance_criteria,
    verifyCommands: target.task.verification.commands.map((command) => command.cmd),
    commitTemplate: `chore(${taskId.toLowerCase()}): ${target.task.title}`,
  };
  const cognitiveContext = compileCognitiveContext(store, target.task, scope.ownerFiles);
  const rendered = renderMicroBrief({ identity, scope, spec, cognitiveContext }, options.maxChars);
  return {
    identity,
    scope,
    spec,
    cognitiveContext,
    renderedMarkdown: rendered.markdown,
    truncated: rendered.truncated,
  };
}

function findTargetTask(
  bundle: LoadedPlanBundle,
  taskId: string
): { task: PlanTaskIR; wave: WaveDefinition } {
  for (const wave of bundle.waves) {
    const task = wave.tasks.find((candidate) => candidate.code === taskId);
    if (task) return { task, wave };
  }
  throw new Error(`Task ${taskId} not found in plan ${bundle.manifest.plan_id}`);
}

function compileCognitiveContext(
  store: BrainStorageDriver,
  task: PlanTaskIR,
  ownerFiles: readonly string[]
): CognitiveMicroBrief["cognitiveContext"] {
  const twoHop = queryTwoHopContext(store, task.urn);
  const siblingProofs = twoHop.siblingTasksOnSameFiles.slice(-2).map((sibling) => ({
    code: sibling.code,
    envelopeSha256: readEnvelopeSha256(store, sibling.code),
  }));
  return {
    siblingProofs,
    matchedInvariants: twoHop.matchedInvariants.map((invariant) => ({
      id: invariant.urn.split(":").pop() ?? invariant.urn,
      rule: invariant.rule ?? "",
    })),
    linkedAdrs: twoHop.linkedAdrs.map((adr) => ({ urn: adr.urn, title: adr.title })),
    pitfalls: recallPitfallsForPaths(store, [...ownerFiles], 3).map((pitfall) => ({
      summary: pitfall.summary,
      failurePattern: pitfall.failure_pattern,
      file: pitfall.owner_files[0] ?? "",
    })),
    evidenceIds: task.projections.evidence?.evidence_ids ?? [],
  };
}

function readEnvelopeSha256(store: BrainStorageDriver, taskCode: string): string {
  const proof = store.get(
    "SELECT envelope_sha256 FROM proof_ledger WHERE task_code = ? ORDER BY recorded_at DESC LIMIT 1;",
    taskCode
  ) as { envelope_sha256: string } | undefined;
  return proof?.envelope_sha256 ?? "";
}

function extractTaskSpec(
  bundle: LoadedPlanBundle,
  taskCode: string,
  waveId: string,
  repoRoot?: string
): string {
  const wave = bundle.manifest.waves.find((candidate) => candidate.id === waveId);
  const specCandidate = wave?.spec_file;
  if (!specCandidate) return "";
  const specPath = resolveSpecPath(bundle.source_path, specCandidate, repoRoot);
  if (!specPath || !existsSync(specPath)) return "";
  const content = readFileSync(specPath, "utf8");
  const heading = new RegExp(`^#{1,6}\\s+.*\\b${escapeRegExp(taskCode)}\\b.*$`, "m");
  const match = heading.exec(content);
  if (!match) return "";
  const start = match.index + match[0].length;
  const nextHeading = content.slice(start).search(/^#{1,6}\s+/m);
  const end = nextHeading < 0 ? content.length : start + nextHeading;
  return content.slice(start, end).trim();
}

function resolveSpecPath(sourcePath: string, specFile: string, repoRoot?: string): string | null {
  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(resolve(repoRoot, specFile), resolve(repoRoot, sourcePath, specFile));
  }
  candidates.push(resolve(specFile), join(sourcePath, specFile), join(dirname(sourcePath), specFile));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type { DocumentNodeIR, ExecutionPolicy };
