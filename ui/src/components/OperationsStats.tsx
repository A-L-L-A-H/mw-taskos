import { StatusBar } from "@moonwitness/ui/components/status-bar";

interface Props {
  readonly activeCount: number;
  readonly staleCount: number;
  readonly heartbeatCount: number;
  readonly agentCount: number;
  readonly ecosystemCount: number;
}

export function OperationsStatusBar({
  activeCount,
  staleCount,
  heartbeatCount,
  agentCount,
  ecosystemCount,
}: Props) {
  return (
    <StatusBar
      steps={[
        { id: "active", label: "Active", state: "active", count: activeCount },
        {
          id: "stale",
          label: "Stale",
          state: staleCount > 0 ? "active" : "done",
          count: staleCount,
        },
        {
          id: "heartbeats",
          label: "Heartbeats",
          state: "done",
          count: heartbeatCount,
        },
        {
          id: "agents",
          label: "Agents",
          state: "done",
          count: agentCount + ecosystemCount,
        },
      ]}
    />
  );
}
