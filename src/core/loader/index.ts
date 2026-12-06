import { join } from "node:path";
import { readdir, stat } from "node:fs/promises";
import type { LoadedPlanBundle } from "../types.js";
import { loadV2Bundle } from "./v2-loader.js";
import { loadLegacyPlan } from "./legacy-loader.js";
import { loadRoadmapBundle } from "./roadmap-loader.js";

export async function loadPlanBundle(
  repoRoot: string,
  planId: string
): Promise<LoadedPlanBundle | null> {
  const planDir = join(repoRoot, ".plan", planId);
  const manifestPath = join(planDir, "manifest.json");

  try {
    await stat(manifestPath);
    return await loadV2Bundle(repoRoot, planId);
  } catch {
    const legacy = await loadLegacyPlan(repoRoot, planId);
    if (legacy) return legacy;
    if (planId === "roadmap") {
      return await loadRoadmapBundle(repoRoot);
    }
    return null;
  }
}

export async function discoverPlans(repoRoot: string): Promise<readonly LoadedPlanBundle[]> {
  const planDir = join(repoRoot, ".plan");
  const bundles: LoadedPlanBundle[] = [];
  const seenIds = new Set<string>();

  try {
    const entries = await readdir(planDir, { withFileTypes: true });
    const planIds = new Set<string>();

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || entry.name === "memory") continue;
        planIds.add(entry.name);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        planIds.add(entry.name.replace(".md", ""));
      }
    }

    for (const planId of planIds) {
      const bundle = await loadPlanBundle(repoRoot, planId);
      if (bundle) {
        bundles.push(bundle);
        seenIds.add(bundle.manifest.plan_id);
      }
    }
  } catch {
    // .plan/ may not exist; still allow docs/roadmap/tasks.json discovery below
  }

  const roadmap = await loadRoadmapBundle(repoRoot);
  if (roadmap && !seenIds.has(roadmap.manifest.plan_id)) {
    bundles.push(roadmap);
  }

  return bundles;
}
