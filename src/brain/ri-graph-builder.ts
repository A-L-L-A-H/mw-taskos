/**
 * Reindex — builds nodes, edges, and FTS rows from plan bundles.
 */

import type { BrainStorageDriver } from "./storage.js";
import { discoverPlans } from "../core/loader.js";
import type { NodeRow, EdgeRow, EpisodeLine } from "./ri-types.js";
import {
  createPlanNode,
  createPlanDocEdge,
  createDocEdge,
  createParentOfEdge,
  createDependsOnEdge,
  createOwnsFileEdge,
  createReadsFileEdge,
  createGovernedByEdge,
  createDocumentsEdge,
  createFtsRow,
  createInvariantNode,
  safeJson,
  loadInvariantRuleIds,
  readInvariantsContent,
} from "./ri-types.js";

export interface BuildGraphInput {
  repoRoot: string;
  planIdFilter?: string;
}

export interface BuildGraphOutput {
  nodes: NodeRow[];
  edges: EdgeRow[];
  ftsRows: Array<{ urn: string; kind: string; plan_id: string; title: string; body: string }>;
  invariantIds: string[];
  bundleCount: number;
}

type PlanBundle = Awaited<ReturnType<typeof discoverPlans>>[number];

function taskOwnerFiles(task: PlanBundle["waves"][number]["tasks"][number]): string[] {
  return Array.isArray(task.governance.owner_files) ? [...task.governance.owner_files] : [];
}

function taskOwnerGlobs(task: PlanBundle["waves"][number]["tasks"][number]): string[] {
  return Array.isArray(task.governance.owner_globs) ? [...task.governance.owner_globs] : [];
}

function buildTaskNode(
  task: PlanBundle["waves"][number]["tasks"][number],
  planId: string,
  waveId: string,
  ownerFiles: readonly string[],
  ownerGlobs: readonly string[]
): NodeRow {
  return {
    urn: task.urn,
    kind: task.kind,
    code: task.code,
    title: task.title,
    plan_id: planId,
    wave_id: waveId,
    status: task.lifecycle.status,
    delivery_stage: task.lifecycle.delivery_stage,
    owner_files: safeJson(ownerFiles),
    metadata_json: safeJson({
      attempts: task.lifecycle.attempts,
      owner_globs: ownerGlobs,
    }),
  };
}

function buildTaskEdges(
  task: PlanBundle["waves"][number]["tasks"][number],
  planId: string,
  waveId: string,
  repoOrg: string,
  repoName: string,
  ownerFiles: readonly string[],
  ownerGlobs: readonly string[],
  urnByCode: ReadonlyMap<string, string>
): EdgeRow[] {
  const edges: EdgeRow[] = [createParentOfEdge(planId, task.urn, waveId)];

  for (const dep of task.graph.depends_on ?? []) {
    const depUrn = urnByCode.get(dep) ?? `urn:mw:work:${repoOrg}/${repoName}:${planId}:*/${dep}`;
    edges.push(createDependsOnEdge(task.urn, depUrn));
  }
  for (const file of ownerFiles) edges.push(createOwnsFileEdge(task.urn, file));
  for (const glob of ownerGlobs) edges.push(createReadsFileEdge(task.urn, glob));
  for (const inv of task.governance.invariants ?? []) {
    edges.push(createGovernedByEdge(task.urn, inv.id, inv.rule));
  }
  for (const docUrn of task.knowledge.doc_urns ?? []) {
    edges.push(createDocumentsEdge(task.urn, docUrn));
  }
  return edges;
}

export interface EnrichedFtsInput {
  readonly urn: string;
  readonly kind: string;
  readonly planId: string;
  readonly planTitle?: string;
  readonly waveId?: string;
  readonly waveTitle?: string;
  readonly code: string;
  readonly displayCode?: string;
  readonly title: string;
  readonly status?: string;
  readonly deliveryStage?: string;
  readonly priority?: string;
  readonly modelTier?: string;
  readonly riskTier?: string;
  readonly blockedReason?: string;
  readonly acceptanceCriteria: readonly string[];
  readonly ownerFiles: readonly string[];
  readonly ownerGlobs: readonly string[];
  readonly invariants?: readonly { readonly id: string; readonly rule: string }[];
  readonly invariantUrns?: readonly string[];
  readonly doNot?: readonly string[];
  readonly dependsOn?: readonly string[];
  readonly verifyCommands?: readonly string[];
  readonly docRefs?: readonly string[];
  readonly labels?: readonly string[];
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "must",
  "only",
  "when",
  "then",
  "else",
  "true",
  "false",
  "src",
  "ts",
  "tsx",
  "js",
  "mjs",
  "json",
  "md",
]);

/**
 * Extract normalized searchable keywords from paths, identifiers, camelCase,
 * snake_case, and kebab-case strings for faster FTS5 BM25 recall.
 */
export function extractFtsKeywords(inputs: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of inputs) {
    if (!raw) continue;
    const expanded = raw
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[^A-Za-z0-9_.-]+/g, " ");
    for (const chunk of expanded.split(/\s+/)) {
      if (!chunk) continue;
      const lower = chunk.toLowerCase();
      if (lower.length >= 2 && !STOP_WORDS.has(lower)) {
        seen.add(lower);
      }
      for (const sub of chunk.split(/[_.-]+/)) {
        const subLower = sub.toLowerCase();
        if (subLower.length >= 2 && !STOP_WORDS.has(subLower)) {
          seen.add(subLower);
        }
      }
    }
  }
  return [...seen].sort();
}

/**
 * Parse learned-invariants.md into id + body pairs so invariants can be
 * indexed directly into `fts_index`.
 */
export function parseInvariantEntries(
  content: string
): Array<{ readonly id: string; readonly title: string; readonly body: string }> {
  const entries: Array<{ id: string; title: string; body: string }> = [];
  let currentId: string | null = null;
  let currentTitle = "";
  let buffer: string[] = [];

  const flush = () => {
    if (!currentId) return;
    entries.push({
      id: currentId,
      title: currentTitle || currentId,
      body: buffer.join("\n").trim(),
    });
    currentId = null;
    currentTitle = "";
    buffer = [];
  };

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match = /^###\s+(INV-[A-Za-z0-9-]+)(?:\s*[—:-]\s*(.*))?$/.exec(trimmed);
    if (match) {
      flush();
      currentId = match[1]!;
      currentTitle = (match[2] ?? "").trim() || currentId;
      continue;
    }
    if (currentId) {
      buffer.push(line);
    }
  }
  flush();
  return entries;
}

/**
 * Build an enriched FTS row containing title, codes, acceptance criteria,
 * owner files/globs, wave/plan tags, invariant rules, governance tags,
 * dependencies, verify commands, and normalized keywords.
 */
export function buildEnrichedTaskFtsRow(
  input: EnrichedFtsInput
): { urn: string; kind: string; plan_id: string; title: string; body: string } {
  const base = createFtsRow({
    urn: input.urn,
    kind: input.kind,
    planId: input.planId,
    code: input.code,
    title: input.title,
    acceptanceCriteria: input.acceptanceCriteria,
    ownerFiles: input.ownerFiles,
    ownerGlobs: input.ownerGlobs,
  });

  const waveTags = [
    input.waveId ? `wave:${input.waveId} ${input.waveId}` : "",
    input.waveTitle ?? "",
    input.planId ? `plan:${input.planId}` : "",
    input.planTitle ?? "",
    input.displayCode && input.displayCode !== input.code ? input.displayCode : "",
  ].filter(Boolean);

  const invariantTags = [
    ...(input.invariants ?? []).flatMap((inv) => [`inv:${inv.id}`, inv.id, inv.rule]),
    ...(input.invariantUrns ?? []),
  ].filter(Boolean);

  const lifecycleTags = [
    input.status ? `status:${input.status}` : "",
    input.deliveryStage ? `stage:${input.deliveryStage}` : "",
    input.priority ? `priority:${input.priority}` : "",
    input.modelTier ? `tier:${input.modelTier}` : "",
    input.riskTier ? `risk:${input.riskTier} ${input.riskTier}` : "",
    input.blockedReason ?? "",
    ...(input.labels ?? []).map((label) => `label:${label} ${label}`),
  ].filter(Boolean);

  const extraText = [
    ...(input.doNot ?? []),
    ...(input.dependsOn ?? []).map((dep) => `dep:${dep} ${dep}`),
    ...(input.verifyCommands ?? []),
    ...(input.docRefs ?? []),
  ].filter(Boolean);

  const keywords = extractFtsKeywords([
    input.code,
    input.displayCode ?? "",
    input.title,
    input.waveId ?? "",
    input.waveTitle ?? "",
    ...input.ownerFiles,
    ...input.ownerGlobs,
    ...input.acceptanceCriteria,
    ...invariantTags,
    ...(input.labels ?? []),
  ]);

  const enrichedBody = [
    base.body,
    waveTags.join(" "),
    invariantTags.join(" "),
    lifecycleTags.join(" "),
    extraText.join(" "),
    keywords.length > 0 ? `keywords: ${keywords.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const displaySuffix =
    input.displayCode && input.displayCode !== input.code ? ` (${input.displayCode})` : "";

  return {
    urn: base.urn,
    kind: base.kind,
    plan_id: base.plan_id,
    title: `${input.code}${displaySuffix} — ${input.title}`,
    body: enrichedBody,
  };
}

function buildBundleGraph(
  bundle: PlanBundle,
  nodes: NodeRow[],
  edges: EdgeRow[],
  ftsRows: BuildGraphOutput["ftsRows"]
): void {
  const planId = bundle.manifest.plan_id;
  nodes.push(createPlanNode(planId, bundle.manifest.title, bundle.format));

  const waveSummary = bundle.waves.map((w) => `${w.wave_id} ${w.title}`).join(" ");
  const planKeywords = extractFtsKeywords([planId, bundle.manifest.title, waveSummary]);
  ftsRows.push({
    urn: `urn:mw:plan:${planId}`,
    kind: "plan",
    plan_id: planId,
    title: `${planId} — ${bundle.manifest.title}`,
    body: [
      bundle.manifest.title,
      `plan:${planId}`,
      waveSummary,
      bundle.manifest.adr_file ?? "",
      planKeywords.length > 0 ? `keywords: ${planKeywords.join(" ")}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  });

  if (bundle.manifest.adr_file) {
    edges.push(createPlanDocEdge(planId, bundle.manifest.adr_file));
  }
  for (const doc of bundle.documents) {
    edges.push(createDocEdge(planId, doc.urn));
  }

  const urnByCode = new Map<string, string>();
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      urnByCode.set(task.code, task.urn);
    }
  }

  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      const ownerFiles = taskOwnerFiles(task);
      const ownerGlobs = taskOwnerGlobs(task);
      nodes.push(buildTaskNode(task, planId, wave.wave_id, ownerFiles, ownerGlobs));
      edges.push(
        ...buildTaskEdges(
          task,
          planId,
          wave.wave_id,
          bundle.manifest.repo.org,
          bundle.manifest.repo.name,
          ownerFiles,
          ownerGlobs,
          urnByCode
        )
      );
      ftsRows.push(
        buildEnrichedTaskFtsRow({
          urn: task.urn,
          kind: task.kind,
          planId,
          planTitle: bundle.manifest.title,
          waveId: wave.wave_id,
          waveTitle: wave.title,
          code: task.code,
          displayCode: task.display_code,
          title: task.title,
          status: task.lifecycle.status,
          deliveryStage: task.lifecycle.delivery_stage,
          priority: task.lifecycle.priority,
          modelTier: task.lifecycle.model_tier,
          riskTier: task.lifecycle.risk_tier,
          blockedReason: task.lifecycle.blocked_reason,
          acceptanceCriteria: task.verification.acceptance_criteria ?? [],
          ownerFiles,
          ownerGlobs,
          invariants: task.governance.invariants ?? [],
          invariantUrns: task.knowledge.invariant_urns ?? [],
          doNot: task.governance.do_not ?? [],
          dependsOn: task.graph.depends_on ?? [],
          verifyCommands: (task.verification.commands ?? []).map((c) => c.cmd),
          docRefs: [
            ...(task.knowledge.spec_files ?? []),
            ...(task.knowledge.adr_files ?? []),
            ...(task.knowledge.doc_urns ?? []),
          ],
          labels: task.projections.labels ?? [],
        })
      );
    }
  }
}

export async function buildGraphFromBundles(input: BuildGraphInput): Promise<BuildGraphOutput> {
  const allBundles = await discoverPlans(input.repoRoot);
  const bundles = input.planIdFilter
    ? allBundles.filter((b: typeof allBundles[number]) => b.manifest.plan_id === input.planIdFilter)
    : allBundles;

  if (input.planIdFilter && bundles.length === 0) {
    throw new Error(`plan not found: ${input.planIdFilter}`);
  }

  const nodes: NodeRow[] = [];
  const edges: EdgeRow[] = [];
  const ftsRows: BuildGraphOutput["ftsRows"] = [];

  for (const bundle of bundles) {
    buildBundleGraph(bundle, nodes, edges, ftsRows);
  }

  // Learned invariants become invariant nodes and FTS rows.
  const invariantsContent = await readInvariantsContent(input.repoRoot);
  const invariantIds = loadInvariantRuleIds(invariantsContent);
  const invariantEntries = parseInvariantEntries(invariantsContent);
  const entryById = new Map(invariantEntries.map((entry) => [entry.id, entry]));
  for (const invId of invariantIds) {
    nodes.push(createInvariantNode(invId));
    const entry = entryById.get(invId);
    const invBody = entry?.body ?? "";
    const invTitle = entry?.title ?? invId;
    const invKeywords = extractFtsKeywords([invId, invTitle, invBody]);
    ftsRows.push({
      urn: `urn:mw:inv:${invId}`,
      kind: "invariant",
      plan_id: "",
      title: `${invId} — ${invTitle}`,
      body: [
        `inv:${invId}`,
        invTitle,
        invBody,
        invKeywords.length > 0 ? `keywords: ${invKeywords.join(" ")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }

  return { nodes, edges, ftsRows, invariantIds, bundleCount: bundles.length };
}