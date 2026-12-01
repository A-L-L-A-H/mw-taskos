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
        { id: "active", label: "Aktif", state: "active", count: activeCount },
        {
          id: "stale",
          label: "Ngantuk",
          state: staleCount > 0 ? "active" : "done",
          count: staleCount,
        },
        {
          id: "heartbeats",
          label: "Absen",
          state: "done",
          count: heartbeatCount,
        },
        {
          id: "agents",
          label: "Crayon",
          state: "done",
          count: agentCount + ecosystemCount,
        },
      ]}
    />
  );
}
