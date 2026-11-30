import type { ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../types";
import "../styles/flow-board.css";

export type FlowLaneId = "ready" | "claimed" | "verifying" | "sealed";

export interface FlowLane {
  readonly id: FlowLaneId;
  readonly title: string;
  readonly tasks: readonly ObservatoryTaskRow[];
}

const LANE_TITLES: Record<FlowLaneId, string> = {
  ready: "Ready",
  claimed: "Claimed",
  verifying: "Verifying",
  sealed: "Sealed",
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

export interface FlowBoardProps {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}

export function FlowBoard({ plan, changedTaskCodes, onSelectTask }: FlowBoardProps) {
  const lanes = buildLanes(plan?.tasks ?? []);

  return (
    <div className="obs-flow-board" role="list" aria-label="Task flow board">
      {lanes.map((lane) => (
        <section className="obs-flow-lane" key={lane.id} data-lane={lane.id} role="listitem">
          <header className="obs-flow-lane-head">
            <span className="obs-flow-lane-title">{lane.title}</span>
            <span className="obs-flow-lane-count">{lane.tasks.length}</span>
          </header>
          <div className="obs-flow-lane-body">
            {lane.tasks.length === 0 ? (
              <p className="obs-flow-empty">Empty</p>
            ) : (
              lane.tasks.map((task) => {
                const blocked = task.status === "blocked";
                return (
                  <button
                    type="button"
                    key={task.urn}
                    className="obs-flow-card"
                    data-lane={lane.id}
                    data-changed={changedTaskCodes?.has(task.code) ? "true" : "false"}
                    data-blocked={blocked ? "true" : "false"}
                    onClick={() => onSelectTask?.(task)}
                  >
                    <span className="obs-flow-card-head">
                      <span className="obs-flow-card-code">{task.code}</span>
                      <span className="obs-flow-card-wave">{task.waveId}</span>
                    </span>
                    <span className="obs-flow-card-title">{task.title}</span>
                    <span className="obs-flow-card-meta">
                      {task.status}
                      {task.attempts > 0 ? ` · try ${task.attempts}` : ""}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
