import { join } from "node:path";
import { readdir } from "node:fs/promises";
import type { LoadedPlanBundle, PlanManifest, WaveDefinition, DocumentNodeIR } from "../types.js";
import { readJson, readText } from "./fs-utils.js";

async function loadWaves(waveDir: string): Promise<WaveDefinition[]> {
  const waves: WaveDefinition[] = [];
  try {
    const waveFiles = await readdir(waveDir);
    for (const waveFile of waveFiles) {
      if (waveFile.endsWith(".json")) {
        const wave = await readJson<WaveDefinition>(join(waveDir, waveFile));
        if (wave) waves.push(wave);
      }
    }
  } catch {
    // no waves directory
  }
  return waves;
}

function buildDocumentNode(
  manifest: PlanManifest,
  docFile: string,
  planId: string
): DocumentNodeIR {
  return {
    urn: `urn:mw:doc:${manifest.repo.org}/${manifest.repo.name}:${docFile.replace(".md", "")}`,
    slug: docFile.replace(".md", ""),
    layer: "specs",
    title: docFile.replace(".md", ""),
    path: `.plan/${planId}/specs/${docFile}`,
    status: "draft",
    linked_task_urns: [],
    tags: [],
  };
}

async function loadDocuments(specDir: string, manifest: PlanManifest, planId: string): Promise<DocumentNodeIR[]> {
  const documents: DocumentNodeIR[] = [];
  try {
    const docFiles = await readdir(specDir);
    for (const docFile of docFiles) {
      if (docFile.endsWith(".md")) {
        await readText(join(specDir, docFile));
        documents.push(buildDocumentNode(manifest, docFile, planId));
      }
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
    loadWaves(join(planDir, "waves")),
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