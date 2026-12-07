import { ChangePulse } from "../ChangePulse";
import { VirtualizedWindow } from "../VirtualizedWindow";
import { FacetBadges } from "./helpers";
import type { ObservatoryTaskRow } from "../../types";

interface Props {
  readonly tasks: readonly ObservatoryTaskRow[];
  readonly selected: ObservatoryTaskRow | null;
  readonly changedTaskCodes: ReadonlySet<string> | undefined;
  readonly onSelect: (task: ObservatoryTaskRow | null) => void;
}

function TaskRow({
  task,
  selected,
  changed,
  onSelect,
}: {
  task: ObservatoryTaskRow;
  selected: boolean;
  changed: boolean;
  onSelect: (task: ObservatoryTaskRow | null) => void;
}) {
  return (
    <ChangePulse changed={changed}>
      <button
        type="button"
        onClick={() => onSelect(selected ? null : task)}
        className={`obs-row ${selected ? "obs-row-selected" : ""}`}
        aria-expanded={selected}
        aria-controls={`drawer-${task.urn}`}
      >
        <div style={{ minWidth: 0 }}>
          <FacetBadges task={task} />
          <div className="obs-card-title">{task.title}</div>
          <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
            {task.ownerFiles.join(" · ") || "glob-owned"}
          </div>
        </div>
        <span className="obs-card-meta">{task.waveId}</span>
      </button>
    </ChangePulse>
  );
}

export function TaskList({ tasks, selected, changedTaskCodes, onSelect }: Props) {
  return (
    <VirtualizedWindow
      items={tasks}
      itemHeight={76}
      maxHeight={560}
      threshold={36}
      overscan={5}
      className="obs-list"
      ariaLabel="Task list"
      getKey={(task) => task.urn}
      renderItem={(task) => (
        <TaskRow
          task={task}
          selected={selected?.code === task.code && selected.urn === task.urn}
          changed={changedTaskCodes?.has(task.code) ?? false}
          onSelect={onSelect}
        />
      )}
    />
  );
}
