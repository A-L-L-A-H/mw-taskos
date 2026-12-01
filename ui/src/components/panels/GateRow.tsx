import { Panel } from "@moonwitness/ui/components/panel";
import type { ObservatoryTaskRow } from "../../types";
import { GateRowFacts, GateRowLists } from "./GateRowParts";

interface Props {
  readonly task: ObservatoryTaskRow;
}

export function GateRow({ task }: Props) {
  return (
    <Panel
      title={`${task.code} · ${task.title}`}
      description={`${task.planId} · ${task.waveId} · ${task.status}`}
      surface="default"
      frame="line"
    >
      <div className="obs-gate-row">
        <GateRowFacts task={task} />
        <GateRowLists task={task} />
      </div>
    </Panel>
  );
}
