import { useMemo, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { FilterFacetBar, type FilterFacet } from "@moonwitness/ui/components/filter-facet-bar";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import type { StatusBarStep } from "@moonwitness/ui/components/status-bar";
import { Toolbar } from "@moonwitness/ui/components/toolbar";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import { useT } from "../../i18n";
import type {
  ActiveLeaseRow,
  DetectedProcessAgent,
  HeartbeatRow,
  ObservatoryPlanSnapshot,
  ObservatoryTaskRow,
  SwarmMemberRow,
} from "../../types";
import { AgentsLeases } from "../command-view/AgentsLeases";
import { filterTasks } from "../command-view/helpers";
import { TaskDrawer } from "../command-view/TaskDrawer";
import { TaskList } from "../command-view/TaskList";
import { WaveCards } from "../command-view/WaveCards";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly leases: readonly ActiveLeaseRow[];
  readonly heartbeats: readonly HeartbeatRow[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly swarmMembers?: readonly SwarmMemberRow[];
  readonly busy?: boolean;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onReap: (taskUrn?: string) => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
}

const STATUSES = ["all", "ready", "in_progress", "done", "blocked"] as const;

export function CommandView({
  plan,
  leases,
  heartbeats,
  detectedAgents,
  swarmMembers = [],
  busy = false,
  changedTaskCodes,
  onReap,
  onAction,
}: Props) {
  const t = useT();
  const [filter, setFilter] = useState<string>("all");
  const [selectedWave, setSelectedWave] = useState<string>("all");
  const [selectedTask, setSelectedTask] = useState<ObservatoryTaskRow | null>(null);
  const [query, setQuery] = useState("");

  const statusSteps = useMemo<StatusBarStep[]>(() => {
    if (!plan) return [];
    return plan.waves.slice(0, 12).map((w) => ({
      id: w.id,
      label: w.id,
      count: w.total,
      state: w.total > 0 && w.done >= w.total ? "done" : w.done > 0 ? "active" : "disabled",
    }));
  }, [plan]);

  const activeFacets = useMemo<FilterFacet[]>(() => {
    const facets: FilterFacet[] = [];
    if (selectedWave !== "all") facets.push({ id: "wave", label: t("common.wave"), value: selectedWave });
    if (filter !== "all") facets.push({ id: "status", label: t("common.status"), value: filter });
    if (query.trim()) facets.push({ id: "query", label: t("app.search"), value: query.trim() });
    return facets;
  }, [selectedWave, filter, query, t]);

  const visibleTasks = useMemo(
    () => filterTasks(plan?.tasks ?? [], selectedWave, filter, query.trim().toLowerCase()),
    [plan, filter, selectedWave, query],
  );

  const removeFacet = (id: string) => {
    if (id === "wave") setSelectedWave("all");
    if (id === "status") setFilter("all");
    if (id === "query") setQuery("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {plan && (
        <WaveCards
          plan={plan}
          steps={statusSteps}
          selectedWave={selectedWave}
          onSelect={setSelectedWave}
        />
      )}

      <div className="obs-grid-2">
        <Panel
          title={t("command.tasksTitle", { count: visibleTasks.length })}
          description={t("command.tasksDescription")}
          surface="default"
          frame="line"
        >
          <Toolbar
            className="obs-task-toolbar"
            filters={
              <Input
                placeholder={t("workboard.searchPlaceholder")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            }
            actions={
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                {STATUSES.map((s) => (
                  <Button key={s} size="xs" variant={filter === s ? "default" : "outline"} onClick={() => setFilter(s)}>
                    {s.toUpperCase()}
                  </Button>
                ))}
              </div>
            }
          />

          {activeFacets.length > 0 && (
            <div style={{ marginBottom: "0.65rem" }}>
              <FilterFacetBar facets={activeFacets} onFacetRemove={removeFacet} />
            </div>
          )}

          <TaskList
            tasks={visibleTasks}
            selected={selectedTask}
            changedTaskCodes={changedTaskCodes}
            onSelect={setSelectedTask}
          />

          {selectedTask && (
            <TaskDrawer
              task={selectedTask}
              leases={leases}
              swarmMembers={swarmMembers}
              busy={busy}
              onAction={onAction}
              onClose={() => setSelectedTask(null)}
            />
          )}
        </Panel>

        <Panel
          title={t("command.activePanelTitle", { count: leases.length })}
          description={t("command.fleetDescription")}
          surface="default"
          frame="line"
          actions={
            <Button size="xs" variant="outline" onClick={() => onReap()}>
              {t("command.wakeSleepers")}
            </Button>
          }
        >
          <AgentsLeases
            leases={leases}
            heartbeats={heartbeats}
            detectedAgents={detectedAgents}
            onReap={onReap}
          />
        </Panel>
      </div>
    </div>
  );
}
