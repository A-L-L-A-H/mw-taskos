import stampBintangUrl from "@moonwitness/assets/illustrations/crayon-pack/stickers/stamp-bintang-100.webp";
import type { ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../../types";
import "../../styles/flow-board.css";
import { buildLanes, laneOf, type FlowLane, type FlowLaneId } from "../../lib/flowLanes";
export { buildLanes, laneOf };
export type { FlowLane, FlowLaneId };
export interface FlowBoardProps {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}

function FlowCard({ laneId, task, changed, blocked, onSelect }: {
  readonly laneId: FlowLaneId;
  readonly task: ObservatoryTaskRow;
  readonly changed: boolean;
  readonly blocked: boolean;
  readonly onSelect?: (task: ObservatoryTaskRow) => void;
}) {
  return (
    <button
      type="button"
      key={task.urn}
      className="obs-flow-card"
      data-lane={laneId}
      data-changed={changed ? "true" : "false"}
      data-blocked={blocked ? "true" : "false"}
      onClick={() => onSelect?.(task)}
    >
      <span className="obs-flow-card-head">
        <span className="obs-flow-card-code">{task.code}</span>
        <span className="obs-flow-card-wave">{task.waveId}</span>
      </span>
      <span className="obs-flow-card-title">{task.title}</span>
      <span className="obs-flow-card-meta">
        {task.status}
        {task.attempts > 0 ? ` · coba ke-${task.attempts}` : ""}
      </span>
    </button>
  );
}

function LaneBody({ lane, changedTaskCodes, onSelectTask }: {
  readonly lane: FlowLane;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}) {
  if (lane.tasks.length === 0) {
    return <p className="obs-flow-empty">Kosong kinclong</p>;
  }
  return (
    lane.tasks.map((task) => {
      const blocked = task.status === "blocked";
      const changed = changedTaskCodes?.has(task.code) ?? false;
      return (
        <FlowCard
          key={task.urn}
          laneId={lane.id}
          task={task}
          changed={changed}
          blocked={blocked}
          onSelect={onSelectTask}
        />
      );
    })
  );
}

function Lane({ lane, changedTaskCodes, onSelectTask }: {
  readonly lane: FlowLane;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}) {
  const id = lane.id;
  const title = lane.title;
  const count = lane.tasks.length;
  return (
    <section className="obs-flow-lane" key={id} data-lane={id} role="listitem">
      <header className="obs-flow-lane-head">
        <span className="obs-flow-lane-title" style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
          {id === "sealed" ? (
            <img
              src={stampBintangUrl}
              alt="Stempel 100"
              style={{ width: "18px", height: "18px", borderRadius: "50%", border: "1.5px solid #07080d" }}
            />
          ) : null}
          {title}
        </span>
        <span className="obs-flow-lane-count">{count}</span>
      </header>
      <div className="obs-flow-lane-body">
        <LaneBody
          lane={lane}
          changedTaskCodes={changedTaskCodes}
          onSelectTask={onSelectTask}
        />
      </div>
    </section>
  );
}

export function FlowBoard({ plan, changedTaskCodes, onSelectTask }: FlowBoardProps) {
  const lanes = buildLanes(plan?.tasks ?? []);
  const laneElements = lanes.map((lane) => (
    <Lane
      key={lane.id}
      lane={lane}
      changedTaskCodes={changedTaskCodes}
      onSelectTask={onSelectTask}
    />
  ));
  return (
    <div className="obs-flow-board" role="list" aria-label="Task flow board">
      {laneElements}
    </div>
  );
}
