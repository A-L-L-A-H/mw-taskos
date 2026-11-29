/**
 * T28b — `/swarm` Model-Tier Wave Manifest Exporter.
 *
 * Generates ready-to-dispatch disjoint `/swarm` worker briefs using
 * `selectDisjointFrontier` + `compileCognitiveMicroBrief` + hybrid model
 * routing (INV-008).
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { normalizeModelTier, type LoadedPlanBundle, type ModelTier, type PlanTaskIR } from "../core/types.js";
import { compileCognitiveMicroBrief, type CognitiveMicroBrief } from "../runner/brief-compiler.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";

/**
 * Vendor-neutral default routing. `ModelTier` is a capability tier, not a
 * product name — a host maps these to whatever runtime it uses via
 * `execution_policy.model_routing` or `--model-routing`.
 */
export const MODEL_TIER_ROUTING: Readonly<Record<Exclude<ModelTier, "human">, string>> = {
  fast: "tier:fast",
  standard: "tier:standard",
  deep: "tier:deep",
  flash: "tier:flash",
  neon: "tier:neon",
  argon: "tier:argon",
};

export interface SwarmWorkerBrief {
  readonly taskCode: string;
  readonly taskUrn: string;
  readonly modelTier: ModelTier;
  readonly routedModel: string;
  readonly brief: CognitiveMicroBrief;
}

export interface SwarmRoutingOptions {
  /** Override model routing from manifest (e.g. manifest.execution_policy.model_routing). */
  readonly modelRouting?: Partial<Record<Exclude<ModelTier, "human">, string>>;
}

/**
 * Resolve model routing for this plan — manifest override wins over defaults.
 */
function resolveRouting(bundle: LoadedPlanBundle): Record<Exclude<ModelTier, "human">, string> {
  const override = bundle.manifest.execution_policy.model_routing;
  return { ...MODEL_TIER_ROUTING, ...(override ?? {}) };
}

export interface SwarmWaveManifest {
  readonly planId: string;
  readonly waveId: string;
  readonly maxParallel: number;
  readonly workers: readonly SwarmWorkerBrief[];
}

/**
 * Export a disjoint `/swarm` wave manifest with model-tier routed briefs.
 */
export function exportSwarmWaveManifest(
  store: BrainStorageDriver,
  bundle: LoadedPlanBundle,
  options: { waveId?: string; maxParallel?: number } & SwarmRoutingOptions = {}
): SwarmWaveManifest {
  const maxParallel = options.maxParallel ?? 4;
  const planId = bundle.manifest.plan_id;
  const routing = { ...resolveRouting(bundle), ...(options.modelRouting ?? {}) };

  const wave = options.waveId
    ? bundle.waves.find((w) => w.wave_id === options.waveId)
    : bundle.waves.find((w) => w.tasks.some((t) => isReady(t, bundle)));

  if (!wave) {
    return { planId, waveId: options.waveId ?? "", maxParallel, workers: [] };
  }

  // Build the wave-scoped DAG and select a disjoint frontier (bounded by
  // maxParallel). Cross-wave dependencies already satisfied (`done`/`skipped`)
  // are intentionally out of scope here: `unmetDependencies` ignores deps
  // absent from the wave-local task map.
  const readyTasks = wave.tasks.filter((t) => isReady(t, bundle));
  const dag = buildWorkGraphDag(wave.tasks);
  const frontierNodes = selectDisjointFrontier(dag, maxParallel)
    .filter((node) => readyTasks.some((r) => r.code === node.code));

  const taskByCode = new Map(wave.tasks.map((t) => [t.code, t] as const));

  const workers: SwarmWorkerBrief[] = frontierNodes.map((node) => {
    const task = taskByCode.get(node.code);
    if (!task) throw new Error(`Task ${node.code} not found in wave`);
    const modelTier = task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier;
    const brief = compileCognitiveMicroBrief(store, bundle, task.code);
    const routedModel =
      modelTier === "human"
        ? "human"
        : resolveTierRoute(bundle, options.modelRouting, modelTier, routing);
    return {
      taskCode: task.code,
      taskUrn: task.urn,
      modelTier,
      routedModel,
      brief,
    };
  });

  return { planId, waveId: wave.wave_id, maxParallel, workers };
}

function resolveTierRoute(
  bundle: LoadedPlanBundle,
  cliRouting: Partial<Record<Exclude<ModelTier, "human">, string>> | undefined,
  modelTier: Exclude<ModelTier, "human">,
  mergedRouting: Record<Exclude<ModelTier, "human">, string>
): string {
  const explicitOverride = cliRouting ?? bundle.manifest.execution_policy.model_routing;
  if (explicitOverride?.[modelTier]) return explicitOverride[modelTier]!;
  const canonical = normalizeModelTier(modelTier);
  if (canonical !== "human" && explicitOverride?.[canonical]) {
    return explicitOverride[canonical]!;
  }
  return mergedRouting[modelTier];
}

function isReady(task: PlanTaskIR, bundle: LoadedPlanBundle): boolean {
  if (task.lifecycle.status !== "todo" && task.lifecycle.status !== "backlog") {
    return false;
  }
  const allTasks = bundle.waves.flatMap((w) => w.tasks);
  return task.graph.depends_on.every((dep) => {
    const depTask = allTasks.find((t) => t.code === dep);
    return depTask?.lifecycle.status === "done" || depTask?.lifecycle.status === "skipped";
  });
}
