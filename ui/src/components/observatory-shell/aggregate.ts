import type {
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  WorkspaceRegistryEntry,
  ObservatorySnapshot,
} from "../../types";

export const ALL_VALUE = "__all__";

export function flattenDag(snapshot: ObservatorySnapshot | null) {
  if (!snapshot?.dag) {
    return {
      nodes: [] as readonly DagNodeSnapshot[],
      cycles: [] as readonly (readonly string[])[],
      criticalPathIds: [] as readonly string[],
    };
  }
  return {
    nodes: snapshot.dag.flatMap((d) => d.nodes) as readonly DagNodeSnapshot[],
    cycles: snapshot.dag.flatMap((d) => d.cycles) as readonly (readonly string[])[],
    criticalPathIds: snapshot.dag.flatMap((d) => d.criticalPathIds) as readonly string[],
  };
}

function sumByPlans(
  plans: readonly ObservatoryPlanSnapshot[],
  pick: (p: ObservatoryPlanSnapshot) => number,
): number {
  let acc = 0;
  for (const p of plans) {
    acc += pick(p);
  }
  return acc;
}

function flatFrontier(plans: readonly ObservatoryPlanSnapshot[]): readonly string[] {
  return plans.flatMap((p) => p.frontier);
}

function flatWaves(plans: readonly ObservatoryPlanSnapshot[]) {
  return plans.flatMap((p) =>
    p.waves.map((w) => ({
      id: `${p.planId}:${w.id}`,
      title: `[${p.planId}] ${w.title}`,
      done: w.done,
      total: w.total,
    })),
  );
}

function flatTasks(plans: readonly ObservatoryPlanSnapshot[]) {
  return plans.flatMap((p) =>
    p.tasks.map((t) => ({ ...t, waveId: `${p.planId}:${t.waveId}` })),
  );
}

export function aggregatePlans(plans: readonly ObservatoryPlanSnapshot[]): ObservatoryPlanSnapshot | undefined {
  if (plans.length === 0) return undefined;
  if (plans.length === 1) return plans[0];
  const total = sumByPlans(plans, (p) => p.total);
  const done = sumByPlans(plans, (p) => p.done);
  const blocked = sumByPlans(plans, (p) => p.blocked);
  const inProgress = sumByPlans(plans, (p) => p.inProgress);
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return {
    planId: ALL_VALUE,
    title: `ALL PLANS (${plans.length})`,
    total,
    done,
    blocked,
    inProgress,
    pct,
    frontier: flatFrontier(plans),
    waves: flatWaves(plans),
    tasks: flatTasks(plans),
  };
}

export function selectedPlanOf(
  plans: readonly ObservatoryPlanSnapshot[],
  selectedPlan: string,
  aggregate: ObservatoryPlanSnapshot | undefined,
): ObservatoryPlanSnapshot | undefined {
  if (selectedPlan === ALL_VALUE) return aggregate;
  return plans.find((p) => p.planId === selectedPlan) ?? aggregate;
}

export function buildHeaderFacets(
  workspaces: readonly WorkspaceRegistryEntry[],
  selectedWorkspace: string,
  selectedPlan: string,
): Array<{ id: string; label: string; value: string }> {
  const facets: Array<{ id: string; label: string; value: string }> = [];
  if (selectedWorkspace !== ALL_VALUE) {
    const found = workspaces.find((w) => w.path === selectedWorkspace);
    facets.push({ id: "workspace", label: "Workspace", value: found?.name ?? selectedWorkspace });
  }
  if (selectedPlan !== ALL_VALUE) {
    facets.push({ id: "plan", label: "Plan", value: selectedPlan });
  }
  return facets;
}