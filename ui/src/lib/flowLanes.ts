import type { ObservatoryTaskRow } from "../types.js";

export type FlowLaneId = "backlog" | "ready" | "claimed" | "verifying" | "blocked" | "sealed";

export interface FlowLane {
  readonly id: FlowLaneId;
  readonly title: string;
  readonly tasks: readonly ObservatoryTaskRow[];
}

const LANE_ORDER: readonly FlowLaneId[] = [
  "backlog",
  "ready",
  "claimed",
  "verifying",
  "blocked",
  "sealed",
];

const LANE_TITLES: Record<FlowLaneId, string> = {
  backlog: "Menunggu Giliran",
  ready: "Siap Diwarnai",
  claimed: "Lagi Dipegang",
  verifying: "Dicek Bu Guru",
  blocked: "Tertahan",
  sealed: "Stempel Bintang 100",
};

export function laneOf(task: ObservatoryTaskRow): FlowLaneId {
  if (task.status === "done" || task.status === "skipped" || task.status === "cancelled") {
    return "sealed";
  }
  if (task.status === "blocked") return "blocked";
  if (task.status === "review") return "verifying";
  if (task.status === "in_progress" || task.status === "claimed") return "claimed";
  if (task.ready) return "ready";
  return "backlog";
}

export function buildLanes(tasks: readonly ObservatoryTaskRow[]): readonly FlowLane[] {
  const buckets: Record<FlowLaneId, ObservatoryTaskRow[]> = {
    backlog: [],
    ready: [],
    claimed: [],
    verifying: [],
    blocked: [],
    sealed: [],
  };

  for (const task of tasks) buckets[laneOf(task)].push(task);

  return LANE_ORDER.map((id) => ({
    id,
    title: LANE_TITLES[id],
    tasks: buckets[id],
  }));
}
