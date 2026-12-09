import { TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import { useT } from "../../i18n";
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
  const t = useT();
  return (
    <TabsList className="obs-tabs obs-tabs-6" aria-label={t("nav.workspacesLabel")}>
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
          <TabsTrigger key={ws.id} value={ws.id} title={t(ws.descriptionKey)}>
            {t(ws.labelKey)}
            {suffix}
          </TabsTrigger>
        );
      })}
    </TabsList>
  );
}
