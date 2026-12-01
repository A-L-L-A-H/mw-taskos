import type { ObservatoryTaskRow } from "../types.js";

export type FlowLaneId = "ready" | "claimed" | "verifying" | "sealed";

export interface FlowLane {
  readonly id: FlowLaneId;
  readonly title: string;
  readonly tasks: readonly ObservatoryTaskRow[];
}

const LANE_TITLES: Record<FlowLaneId, string> = {
  ready: "Siap Diwarnai",
  claimed: "Lagi Dipegang",
  verifying: "Dicek Bu Guru",
  sealed: "Stempel Bintang 100",
};

export function laneOf(task: ObservatoryTaskRow): FlowLaneId {
  if (task.status === "done" || task.status === "skipped") return "sealed";
  if (task.status === "review") return "verifying";
  if (task.ready) return "ready";
  return "claimed";
}

export function buildLanes(tasks: readonly ObservatoryTaskRow[]): readonly FlowLane[] {
  const buckets: Record<FlowLaneId, ObservatoryTaskRow[]> = {
    ready: [],
    claimed: [],
    verifying: [],
    sealed: [],
  };

  for (const task of tasks) buckets[laneOf(task)].push(task);

  return (["ready", "claimed", "verifying", "sealed"] as const).map((id) => ({
    id,
    title: LANE_TITLES[id],
    tasks: buckets[id],
  }));
}
