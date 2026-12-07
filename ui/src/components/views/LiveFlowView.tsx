import type { ObservatoryPlanSnapshot, ObservatorySnapshot } from "../../types";
import { LiveFlowStudio } from "../live-flow/LiveFlowStudio";
import "../../styles/live-flow.css";

export interface LiveFlowViewProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly selectedTaskCode?: string | null;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (taskCode: string) => void;
  readonly onAction?: (
    action: "kill" | "restart" | "escalate" | "handoff" | "reap",
    target: { taskCode?: string; memberName?: string; taskUrn?: string }
  ) => void;
  readonly onSwitchToWorkboard?: () => void;
}

export function LiveFlowView(props: LiveFlowViewProps) {
  return <LiveFlowStudio {...props} />;
}
