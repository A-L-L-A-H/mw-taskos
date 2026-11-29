import { useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { FilterFacetBar, type FilterFacet } from "@moonwitness/ui/components/filter-facet-bar";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusBar, type StatusBarStep } from "@moonwitness/ui/components/status-bar";
import { Toolbar } from "@moonwitness/ui/components/toolbar";
import type { ActiveLeaseRow, DetectedProcessAgent, HeartbeatRow, ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../types";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly leases: readonly ActiveLeaseRow[];
  readonly heartbeats: readonly HeartbeatRow[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly onReap: (taskUrn?: string) => void;
}

function statusVariant(status: string) {
  if (status === "done" || status === "skipped") return "success";
  if (status === "in_progress" || status === "working") return "cyan";
  if (status === "blocked") return "destructive";
  return "primary";
}

function toQuestStatus(done: number, total: number): "completed" | "active" | "locked" {
  if (total > 0 && done >= total) return "completed";
  if (done > 0) return "active";
  return "locked";
}

export function CommandView({ plan, leases, heartbeats, detectedAgents, onReap }: Props) {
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
    if (selectedWave !== "all") facets.push({ id: "wave", label: "Wave", value: selectedWave });
    if (filter !== "all") facets.push({ id: "status", label: "Status", value: filter });
    if (query.trim()) facets.push({ id: "query", label: "Search", value: query.trim() });
    return facets;
  }, [selectedWave, filter, query]);

  const filteredTasks = useMemo(() => {
    if (!plan) return [];
    const needle = query.trim().toLowerCase();
    return [...plan.tasks.filter((t) => {
      if (selectedWave !== "all" && t.waveId !== selectedWave) return false;
      if (filter === "ready" && !t.ready) return false;
      if (filter !== "all" && filter !== "ready" && t.status !== filter) return false;
      if (!needle) return true;
      return (
        t.code.toLowerCase().includes(needle) ||
        t.title.toLowerCase().includes(needle) ||
        t.ownerFiles.some((f) => f.toLowerCase().includes(needle))
      );
    })].sort((left, right) => {
      const rank = (task: ObservatoryTaskRow) => task.ready ? 0 : task.status === "in_progress" ? 1 : task.status === "blocked" ? 3 : task.status === "done" || task.status === "skipped" ? 4 : 2;
      return rank(left) - rank(right) || left.planId.localeCompare(right.planId) || left.waveId.localeCompare(right.waveId) || left.code.localeCompare(right.code);
    });
  }, [plan, filter, selectedWave, query]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {plan && (
        <Panel
          title={`Waves (${plan.waves.length})`}
          description={`Ready frontier: ${plan.frontier.join(", ") || "none"}${selectedWave !== "all" ? ` · Filtered: ${selectedWave}` : ""}`}
          surface="default"
          frame="scuffed"
          actions={
            selectedWave !== "all" ? (
              <Button size="xs" variant="outline" onClick={() => setSelectedWave("all")}>
                All Waves
              </Button>
            ) : null
          }
        >
          {statusSteps.length > 0 && (
            <div style={{ marginBottom: "0.85rem" }}>
              <StatusBar steps={statusSteps} />
            </div>
          )}
          <div className="obs-wave-grid">
            {plan.waves.map((w) => {
              const active = selectedWave === w.id;
              const qStatus = toQuestStatus(w.done, w.total);
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setSelectedWave(active ? "all" : w.id)}
                  className={`obs-wave-card ${active ? "active" : ""} ${qStatus === "completed" ? "completed" : ""}`}
                  aria-pressed={active}
                >
                  <div style={{ marginBottom: "0.5rem" }}>
                    <strong className="obs-code-tag" style={{fontSize: "0.85rem"}}>{w.id}</strong>
                    <span className="obs-card-meta" style={{ marginLeft: "0.5rem" }}>{w.title}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.35rem" }}>
                    <span className="obs-card-meta">{w.done}/{Math.max(1, w.total)} tasks</span>
                    <Badge variant={qStatus === "completed" ? "success" : qStatus === "active" ? "cyan" : "default"} size="sm">{qStatus}</Badge>
                  </div>
                  {active && <Badge variant="cyan" size="sm">ACTIVE FILTER</Badge>}
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      <div className="obs-grid-2">
        <Panel
          title={`Task WorkGraph (${filteredTasks.length})`}
          description="Click any task to inspect its dependencies, owner allowlist & URN"
          surface="default"
          frame="line"
        >
          <Toolbar
            className="obs-task-toolbar"
            filters={
              <Input
                placeholder="Filter by code, title, or owned file..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            }
            actions={
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                {(["all", "ready", "in_progress", "done", "blocked"] as const).map((f) => (
                  <Button key={f} size="xs" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
                    {f.toUpperCase()}
                  </Button>
                ))}
              </div>
            }
          />

          {activeFacets.length > 0 && (
            <div style={{ marginBottom: "0.65rem" }}>
              <FilterFacetBar
                facets={activeFacets}
                onFacetRemove={(id) => {
                  if (id === "wave") setSelectedWave("all");
                  if (id === "status") setFilter("all");
                  if (id === "query") setQuery("");
                }}
              />
            </div>
          )}

          <div className="obs-list">
            {filteredTasks.map((t) => {
              const isSelected = selectedTask?.code === t.code && selectedTask?.urn === t.urn;
              return (
                <button
                  key={t.urn}
                  type="button"
                  onClick={() => setSelectedTask(isSelected ? null : t)}
                  className={`obs-row ${isSelected ? "obs-row-selected" : ""}`}
                  aria-expanded={isSelected}
                  aria-controls={`drawer-${t.urn}`}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                      <strong className="obs-code-tag">{t.code}</strong>
                      <Badge variant="default" size="sm">{t.planId}</Badge>
                      <Badge variant={statusVariant(t.status)} size="sm">{t.status}</Badge>
                      <Badge variant="magenta" size="sm">{t.tier}</Badge>
                      {t.ready && <Badge variant="cyan" size="sm">READY</Badge>}
                      {t.attempts > 0 && <Badge variant="warning" size="sm">try:{t.attempts}</Badge>}
                    </div>
                    <div className="obs-card-title">{t.title}</div>
                    <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
                      {t.ownerFiles.join(" · ") || "glob-owned"}
                    </div>
                  </div>
                  <span className="obs-card-meta">{t.waveId}</span>
                </button>
              );
            })}
          </div>

          {selectedTask && (
            <div
              id={`drawer-${selectedTask.urn}`}
              className="obs-drawer"
              role="region"
              aria-labelledby={`drawer-title-${selectedTask.urn}`}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                <strong id={`drawer-title-${selectedTask.urn}`} className="obs-code-tag">{selectedTask.code} · {selectedTask.waveId} ({selectedTask.risk})</strong>
                <Button size="xs" variant="outline" onClick={() => setSelectedTask(null)}>Close</Button>
              </div>
              <div className="obs-card-meta" style={{ marginBottom: "0.35rem" }}>{selectedTask.urn}</div>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.4rem" }}>
                <span className="obs-card-meta">Depends on:</span>
                {selectedTask.dependsOn.length === 0 ? (
                  <Badge variant="cyan" size="sm">Root Task</Badge>
                ) : (
                  selectedTask.dependsOn.map((dep) => <Badge key={dep} variant="default" size="sm">{dep}</Badge>)
                )}
              </div>
              <pre className="obs-pre">{selectedTask.ownerFiles.join("\n")}</pre>
            </div>
          )}
        </Panel>

        <Panel
          title={`Live AI Agents & Leases (${leases.length} active)`}
          description="Running runtimes + SQLite leases + heartbeat telemetry"
          surface="default"
          frame="line"
          actions={
            <Button size="xs" variant="outline" onClick={() => onReap()}>
              Reap Expired
            </Button>
          }
        >
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
            {detectedAgents.length === 0 ? (
              <span className="obs-card-meta">No external agent CLI processes currently active</span>
            ) : (
              detectedAgents.map((a) => (
                <Badge key={a.id} variant="cyan">{a.name} ({a.processCount})</Badge>
              ))
            )}
          </div>
          <div className="obs-list">
            {leases.map((l) => (
              <div key={l.taskUrn + l.sessionId} className="obs-row">
                <div>
                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                    <Badge variant="primary" size="sm">{l.agentRuntime}</Badge>
                    <Badge variant="magenta" size="sm">{l.modelTier}</Badge>
                    <span className="obs-mono">{l.sessionId}</span>
                  </div>
                  <div className="obs-mono" style={{ marginTop: "0.25rem" }}>{l.taskUrn}</div>
                  <div className="obs-card-meta">expires {l.expiresAt}</div>
                </div>
                <Button size="xs" variant="destructive" onClick={() => onReap(l.taskUrn)}>Release</Button>
              </div>
            ))}
            {heartbeats.map((hb) => (
              <div key={hb.heartbeat_id} className="obs-row">
                <div>
                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                    <Badge variant={statusVariant(hb.status)} size="sm">{hb.status}</Badge>
                    <strong className="obs-mono">{hb.agent_runtime}</strong>
                    <span className="obs-card-meta">{hb.model_tier}</span>
                  </div>
                  <div className="obs-mono" style={{ marginTop: "0.2rem" }}>
                    {hb.task_urn || "(no task)"} {hb.note ? `- ${hb.note}` : ""}
                  </div>
                </div>
                <span className="obs-card-meta">{hb.recorded_at.slice(11, 19)}Z</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
