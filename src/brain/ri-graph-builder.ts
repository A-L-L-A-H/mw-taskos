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

function buildBundleGraph(
  bundle: PlanBundle,
  nodes: NodeRow[],
  edges: EdgeRow[],
  ftsRows: BuildGraphOutput["ftsRows"]
): void {
  const planId = bundle.manifest.plan_id;
  nodes.push(createPlanNode(planId, bundle.manifest.title, bundle.format));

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
        createFtsRow({
          urn: task.urn,
          kind: task.kind,
          planId,
          code: task.code,
          title: task.title,
          acceptanceCriteria: task.verification.acceptance_criteria ?? [],
          ownerFiles: [...ownerFiles],
          ownerGlobs: [...ownerGlobs],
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

  // Learned invariants become invariant nodes.
  const invariantsContent = await readInvariantsContent(input.repoRoot);
  const invariantIds = loadInvariantRuleIds(invariantsContent);
  for (const invId of invariantIds) {
    nodes.push(createInvariantNode(invId));
  }

  return { nodes, edges, ftsRows, invariantIds, bundleCount: bundles.length };
}