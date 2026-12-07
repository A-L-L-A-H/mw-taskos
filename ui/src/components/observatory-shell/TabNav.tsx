import { TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import { WORKSPACE_TABS } from "./constants";

export function TabNav({
  activeSwarmMembers,
  activeLeases = 0,
  escalationCount = 0,
}: {
  readonly activeSwarmMembers: number;
  readonly activeLeases?: number;
  readonly escalationCount?: number;
}) {
  return (
    <TabsList className="obs-tabs obs-tabs-6" aria-label="Observatory workspaces">
      {WORKSPACE_TABS.map((ws) => {
        let suffix = "";
        if (ws.id === "swarm") {
          suffix = escalationCount > 0
            ? ` (${activeSwarmMembers} · ${escalationCount}!)`
            : ` (${activeSwarmMembers})`;
        } else if (ws.id === "operations" && activeLeases > 0) {
          suffix = ` (${activeLeases})`;
        }
        return (
          <TabsTrigger key={ws.id} value={ws.id} title={ws.description}>
            {ws.label}
            {suffix}
          </TabsTrigger>
        );
      })}
    </TabsList>
  );
}
