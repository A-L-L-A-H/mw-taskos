import { join, relative, resolve, sep as pathSep } from "node:path";
import { readdir } from "node:fs/promises";
import type {
  LoadedPlanBundle,
  PlanManifest,
  PlanTaskIR,
  WaveDefinition,
  DocumentNodeIR,
} from "../types.js";
import { buildWorkUrn } from "../urn.js";
import { readJson, readText } from "./fs-utils.js";

function isContainedRelativePath(repoRoot: string, relPath: string): string | null {
  if (!relPath || relPath.includes("\\") || relPath.startsWith("/")) return null;
  const rootAbs = resolve(repoRoot);
  const fullAbs = resolve(rootAbs, relPath);
  const rel = relative(rootAbs, fullAbs);
  if (!rel || rel === ".." || rel.startsWith(`..${pathSep}`)) return null;
  return fullAbs;
}

function hydrateTaskDefaults(
  raw: Record<string, unknown>,
  manifest: PlanManifest,
  waveId: string
): PlanTaskIR {
  const code = String(raw.code ?? "");
  const org = manifest.repo?.org || "local";
  const repo = manifest.repo?.name || "repo";
  const urn =
    typeof raw.urn === "string" && raw.urn.startsWith("urn:mw:work:")
      ? raw.urn
      : buildWorkUrn({ org, repo, planId: manifest.plan_id, waveId, taskId: code });

  const lifecycleRaw = (raw.lifecycle ?? {}) as Record<string, unknown>;
  const govRaw = (raw.governance ?? {}) as Record<string, unknown>;
  const graphRaw = (raw.graph ?? {}) as Record<string, unknown>;
  const knowRaw = (raw.knowledge ?? {}) as Record<string, unknown>;
  const verRaw = (raw.verification ?? {}) as Record<string, unknown>;
  const projRaw = (raw.projections ?? {}) as Record<string, unknown>;

  return {
    ...(raw as unknown as PlanTaskIR),
    urn,
    code,
    kind: (raw.kind as PlanTaskIR["kind"]) ?? "task",
    lifecycle: {
      status: (lifecycleRaw.status as PlanTaskIR["lifecycle"]["status"]) ?? "todo",
      delivery_stage:
        (lifecycleRaw.delivery_stage as PlanTaskIR["lifecycle"]["delivery_stage"]) ?? "local",
      ...(lifecycleRaw.priority !== undefined
        ? { priority: lifecycleRaw.priority as PlanTaskIR["lifecycle"]["priority"] }
        : {}),
      ...(lifecycleRaw.model_tier !== undefined
        ? { model_tier: lifecycleRaw.model_tier as PlanTaskIR["lifecycle"]["model_tier"] }
        : {}),
      ...(lifecycleRaw.risk_tier !== undefined
        ? { risk_tier: lifecycleRaw.risk_tier as PlanTaskIR["lifecycle"]["risk_tier"] }
        : {}),
      attempts: typeof lifecycleRaw.attempts === "number" ? lifecycleRaw.attempts : 0,
      ...(typeof lifecycleRaw.blocked_reason === "string"
        ? { blocked_reason: lifecycleRaw.blocked_reason }
        : {}),
    },
    governance: {
      owner_files: Array.isArray(govRaw.owner_files) ? (govRaw.owner_files as string[]) : [],
      owner_globs: Array.isArray(govRaw.owner_globs) ? (govRaw.owner_globs as string[]) : [],
      ...(Array.isArray(govRaw.invariants)
        ? { invariants: govRaw.invariants as PlanTaskIR["governance"]["invariants"] }
        : {}),
      ...(Array.isArray(govRaw.do_not) ? { do_not: govRaw.do_not as string[] } : {}),
    },
    graph: {
      depends_on: Array.isArray(graphRaw.depends_on) ? (graphRaw.depends_on as string[]) : [],
    },
    knowledge: {
      spec_files: Array.isArray(knowRaw.spec_files)
        ? (knowRaw.spec_files as string[])
        : [`.plan/${manifest.plan_id}/specs/${waveId}.md`],
      adr_files: Array.isArray(knowRaw.adr_files)
        ? (knowRaw.adr_files as string[])
        : manifest.adr_file
          ? [manifest.adr_file]
          : [],
      invariant_urns: Array.isArray(knowRaw.invariant_urns)
        ? (knowRaw.invariant_urns as string[])
        : [],
      doc_urns: Array.isArray(knowRaw.doc_urns) ? (knowRaw.doc_urns as string[]) : [],
    },
    verification: {
      commands: Array.isArray(verRaw.commands)
        ? (verRaw.commands as PlanTaskIR["verification"]["commands"])
        : [],
      acceptance_criteria: Array.isArray(verRaw.acceptance_criteria)
        ? (verRaw.acceptance_criteria as string[])
        : [],
    },
    projections: {
      ...projRaw,
      taskos_code:
        typeof projRaw.taskos_code === "string" && projRaw.taskos_code
          ? projRaw.taskos_code
          : code,
    },
  };
}

function hydrateWave(wave: WaveDefinition, manifest: PlanManifest): WaveDefinition {
  return {
    ...wave,
    tasks: (wave.tasks ?? []).map((t) =>
      hydrateTaskDefaults(t as unknown as Record<string, unknown>, manifest, wave.wave_id)
    ),
  };
}

async function loadWaves(
  repoRoot: string,
  waveDir: string,
  manifest: PlanManifest
): Promise<WaveDefinition[]> {
  const wavesById = new Map<string, WaveDefinition>();

  // 1. Load any explicit JSON wave_file paths declared in manifest.waves[]
  for (const waveRef of manifest.waves ?? []) {
    if (!waveRef.wave_file || !waveRef.wave_file.endsWith(".json")) continue;
    const absPath = isContainedRelativePath(repoRoot, waveRef.wave_file);
    if (!absPath) continue;
    const wave = await readJson<WaveDefinition>(absPath);
    if (wave && Array.isArray(wave.tasks)) {
      wavesById.set(wave.wave_id, hydrateWave(wave, manifest));
    }
  }

  // 2. Also scan .plan/<planId>/waves/*.json (backward-compatible with legacy test fixtures)
  try {
    const waveFiles = await readdir(waveDir);
    for (const waveFile of waveFiles.sort()) {
      if (!waveFile.endsWith(".json")) continue;
      const wave = await readJson<WaveDefinition>(join(waveDir, waveFile));
      if (wave && Array.isArray(wave.tasks) && !wavesById.has(wave.wave_id)) {
        wavesById.set(wave.wave_id, hydrateWave(wave, manifest));
      }
    }
  } catch {
    // no waves directory
  }

  // Preserve manifest.waves order first, then any extra discovered waves
  const ordered: WaveDefinition[] = [];
  const seen = new Set<string>();
  for (const waveRef of manifest.waves ?? []) {
    const found = wavesById.get(waveRef.id);
    if (found) {
      ordered.push(found);
      seen.add(found.wave_id);
    }
  }
  for (const [waveId, wave] of wavesById) {
    if (!seen.has(waveId)) ordered.push(wave);
  }
  return ordered;
}

function buildDocumentNode(
  manifest: PlanManifest,
  docFile: string,
  planId: string
): DocumentNodeIR {
  const org = manifest.repo?.org || "local";
  const repo = manifest.repo?.name || "repo";
  return {
    urn: `urn:mw:doc:${org}/${repo}:${docFile.replace(".md", "")}`,
    slug: docFile.replace(".md", ""),
    layer: "specs",
    title: docFile.replace(".md", ""),
    path: `.plan/${planId}/specs/${docFile}`,
    status: "draft",
    linked_task_urns: [],
    tags: [],
  };
}

async function loadDocuments(
  specDir: string,
  manifest: PlanManifest,
  planId: string
): Promise<DocumentNodeIR[]> {
  const documents: DocumentNodeIR[] = [];
  const seenSlugs = new Set<string>();

  for (const doc of manifest.documents ?? []) {
    seenSlugs.add(doc.slug);
    documents.push({
      urn: doc.urn,
      slug: doc.slug,
      layer: doc.layer,
      title: doc.title,
      path: doc.path,
      status: "accepted",
      linked_task_urns: [],
      tags: [],
    });
  }

  try {
    const docFiles = await readdir(specDir);
    for (const docFile of docFiles) {
      if (!docFile.endsWith(".md")) continue;
      const slug = docFile.replace(".md", "");
      if (seenSlugs.has(slug)) continue;
      await readText(join(specDir, docFile));
      documents.push(buildDocumentNode(manifest, docFile, planId));
    }
  } catch {
    // no specs directory
  }
  return documents;
}

export async function loadV2Bundle(
  repoRoot: string,
  planId: string
): Promise<LoadedPlanBundle | null> {
  const planDir = join(repoRoot, ".plan", planId);
  const manifestPath = join(planDir, "manifest.json");
  const manifest = await readJson<PlanManifest>(manifestPath);
  if (!manifest) return null;

  const [waves, documents] = await Promise.all([
    loadWaves(repoRoot, join(planDir, "waves"), manifest),
    loadDocuments(join(planDir, "specs"), manifest, planId),
  ]);

  return {
    format: "plan-taskos/v1",
    manifest,
    waves,
    documents,
    source_path: `.plan/${planId}`,
  };
}
