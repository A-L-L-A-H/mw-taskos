import { join } from "node:path";
import { readdir, stat } from "node:fs/promises";
import type { LoadedPlanBundle } from "../types.js";
import { loadV2Bundle } from "./v2-loader.js";
import { loadLegacyPlan } from "./legacy-loader.js";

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
    return await loadLegacyPlan(repoRoot, planId);
  }
}

export async function discoverPlans(repoRoot: string): Promise<readonly LoadedPlanBundle[]> {
  const planDir = join(repoRoot, ".plan");
  try {
    const entries = await readdir(planDir, { withFileTypes: true });
    const planIds = new Set<string>();

    for (const entry of entries) {
      if (entry.isDirectory()) {
        planIds.add(entry.name);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        planIds.add(entry.name.replace(".md", ""));
      }
    }

    const bundles: LoadedPlanBundle[] = [];
    for (const planId of planIds) {
      const bundle = await loadPlanBundle(repoRoot, planId);
      if (bundle) bundles.push(bundle);
    }
    return bundles;
  } catch {
    return [];
  }
}