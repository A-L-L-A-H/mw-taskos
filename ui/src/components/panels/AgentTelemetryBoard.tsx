import { useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { taskOsFetch, type InlineActionTarget, type InlineFlowAction } from "../../app-actions";
import type { AgentEcosystemEntry, AgentSessionTelemetry, SwarmMemberRow } from "../../types";

interface Props {
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly sessions: readonly AgentSessionTelemetry[];
  readonly swarmMembers?: readonly SwarmMemberRow[];
  readonly busy?: boolean;
  readonly onRefresh?: () => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
}

type TelemetryFilter = "all" | "live" | "installed" | "ide" | "cli" | "orchestrator";

const FILTER_OPTIONS: readonly { readonly id: TelemetryFilter; readonly label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "live", label: "Lagi Mewarnai" },
  { id: "installed", label: "Terpasang" },
  { id: "ide", label: "IDE" },
  { id: "cli", label: "CLI" },
  { id: "orchestrator", label: "Orkestrator" },
];

function formatRelativeTime(iso: string | undefined): string {
  if (!iso) return "just now";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

function sessionStatusVariant(status: AgentSessionTelemetry["status"]): "live" | "ready" | "dirty" | "absent" {
  if (status === "working" || status === "active") return "live";
  if (status === "waiting") return "dirty";
  if (status === "idle") return "ready";
  return "absent";
}

function agentVariant(agent: AgentEcosystemEntry): "live" | "ready" | "absent" {
  return agent.running ? "live" : agent.installed ? "ready" : "absent";
}

function agentLabel(agent: AgentEcosystemEntry): string {
  return agent.running ? `LIVE (${agent.processCount})` : agent.installed ? "READY" : "ABSENT";
}

function HeroStrip({
  ecosystem,
  sessions,
}: {
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly sessions: readonly AgentSessionTelemetry[];
}) {
  const liveAgents = ecosystem.filter((a) => a.running).length;
  const installedAgents = ecosystem.filter((a) => a.installed).length;
  const distinctModels = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) if (s.model) set.add(s.model);
    for (const e of ecosystem) if (e.activeModel) set.add(e.activeModel);
    return [...set];
  }, [sessions, ecosystem]);
  const distinctProjects = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) if (s.projectName) set.add(s.projectName);
    for (const e of ecosystem) {
      for (const p of e.activeProjects ?? []) set.add(p);
    }
    return [...set];
  }, [sessions, ecosystem]);

  return (
    <div className="obs-telemetry-hero" role="region" aria-label="Coding agent telemetry summary">
      <div className="obs-telemetry-kpi" data-tone={liveAgents > 0 ? "live" : "default"}>
        <span className="obs-telemetry-kpi-label">Crayon Aktif</span>
        <strong className="obs-telemetry-kpi-value">{liveAgents}</strong>
        <span className="obs-telemetry-kpi-sub">lagi mewarnai sekarang</span>
      </div>
      <div className="obs-telemetry-kpi" data-tone={sessions.length > 0 ? "accent" : "default"}>
        <span className="obs-telemetry-kpi-label">Sesi Berjalan</span>
        <strong className="obs-telemetry-kpi-value">{sessions.length}</strong>
        <span className="obs-telemetry-kpi-sub">proses + detak jantung + izin</span>
      </div>
      <div className="obs-telemetry-kpi">
        <span className="obs-telemetry-kpi-label">Otak / Model</span>
        <strong className="obs-telemetry-kpi-value">{distinctModels.length}</strong>
        <span className="obs-telemetry-kpi-sub" title={distinctModels.join(", ")}>
          {distinctModels.slice(0, 2).join(", ") || "belum ada model"}
        </span>
      </div>
      <div className="obs-telemetry-kpi">
        <span className="obs-telemetry-kpi-label">Kelas / Repo</span>
        <strong className="obs-telemetry-kpi-value">{distinctProjects.length}</strong>
        <span className="obs-telemetry-kpi-sub" title={distinctProjects.join(", ")}>
          {distinctProjects.slice(0, 2).join(", ") || "kelas lagi santai"}
        </span>
      </div>
      <div className="obs-telemetry-kpi">
        <span className="obs-telemetry-kpi-label">Kotak 24 Crayon</span>
        <strong className="obs-telemetry-kpi-value">
          {installedAgents}/{ecosystem.length}
        </strong>
        <span className="obs-telemetry-kpi-sub">alat terabsen di PC</span>
      </div>
    </div>
  );
}

function SessionCard({
  session,
  swarmMember,
  busy,
  onSelectProject,
  onAction,
}: {
  readonly session: AgentSessionTelemetry;
  readonly swarmMember?: SwarmMemberRow;
  readonly busy?: boolean;
  readonly onSelectProject?: (projectName: string) => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
}) {
  const isLive = session.status === "working" || session.status === "active";
  const resolvedMemberName = swarmMember?.name ?? (session.sessionId.startsWith("swarm-") ? session.sessionId.slice(6) : undefined);
  const resolvedTaskCode = session.taskCode ?? (swarmMember?.task_code || undefined);
  const resolvedTaskUrn = swarmMember?.task_urn || undefined;
  return (
    <article className="obs-session-card" data-status={session.status}>
      <div className="obs-session-head">
        <div className="obs-session-title-wrap">
          <span className="obs-session-agent">
            <span className="obs-session-dot" aria-hidden="true" />
            {session.agentName}
          </span>
          <div className="obs-agent-chips">
            <Badge variant="default" size="sm">
              {session.category.toUpperCase()}
            </Badge>
            <Badge variant="default" size="sm">
              {session.source}
            </Badge>
            {session.taskCode && (
              <Badge variant="primary" size="sm">
                {session.taskCode}
              </Badge>
            )}
          </div>
        </div>
        <StatusPill variant={sessionStatusVariant(session.status)} size="sm" pulse={isLive}>
          {session.status.toUpperCase()}
        </StatusPill>
      </div>

      <div className="obs-session-meta-grid">
        <div className="obs-session-field">
          <span className="obs-session-field-label">Model</span>
          <span className="obs-session-field-value" title={session.model ?? "auto / default"}>
            {session.model ?? "auto / default"}
          </span>
        </div>
        <div className="obs-session-field">
          <span className="obs-session-field-label">Project</span>
          {session.projectName && onSelectProject ? (
            <button
              type="button"
              className="obs-session-field-value"
              style={{
                background: "none",
                border: "none",
                padding: 0,
                textAlign: "left",
                cursor: "pointer",
                textDecoration: "underline",
              }}
              title={session.projectPath ?? session.projectName}
              onClick={() => onSelectProject(session.projectName!)}
            >
              {session.projectName}
            </button>
          ) : (
            <span
              className="obs-session-field-value"
              title={session.projectPath ?? session.projectName ?? "global / workspace"}
            >
              {session.projectName ?? "global"}
            </span>
          )}
        </div>
        <div className="obs-session-field">
          <span className="obs-session-field-label">Session</span>
          <span className="obs-session-field-value" title={session.sessionId}>
            {session.sessionId}
          </span>
        </div>
        <div className="obs-session-field">
          <span className="obs-session-field-label">Activity</span>
          <span className="obs-session-field-value">{formatRelativeTime(session.lastSeenAt)}</span>
        </div>
      </div>

      <div className="obs-session-foot">
        <span>{session.pid ? `PID ${session.pid}` : "taskos telemetry"}</span>
        {session.processCount && session.processCount > 1 && <span>{session.processCount} procs</span>}
        {onAction && (resolvedMemberName || resolvedTaskCode) && (
          <div style={{ display: "flex", gap: "0.3rem", marginLeft: "auto", flexWrap: "wrap" }}>
            {resolvedMemberName && (
              <Button
                size="xs"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  onAction("kill", {
                    memberName: resolvedMemberName,
                    taskCode: resolvedTaskCode,
                    taskUrn: resolvedTaskUrn,
                  })
                }
              >
                Kill
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                onAction("restart", {
                  memberName: resolvedMemberName ?? session.agentId,
                  taskCode: resolvedTaskCode,
                  runtime: session.agentId,
                })
              }
            >
              Restart
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                onAction("escalate", {
                  memberName: resolvedMemberName,
                  taskCode: resolvedTaskCode,
                  taskUrn: resolvedTaskUrn,
                })
              }
            >
              Escalate
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}

function AgentEcosystemCard({ agent }: { readonly agent: AgentEcosystemEntry }) {
  const variant = agentVariant(agent);
  const label = agentLabel(agent);
  const sessionCount = agent.activeSessions?.length ?? 0;

  return (
    <div className="obs-agent-card-rich" data-installed={agent.installed} data-running={agent.running}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
        <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {agent.name}
        </strong>
        <StatusPill variant={variant} size="sm" pulse={agent.running}>
          {label}
        </StatusPill>
      </div>

      <div className="obs-agent-chips">
        <Badge variant="default" size="sm">
          {agent.category}
        </Badge>
        {agent.activeModel && (
          <Badge variant="primary" size="sm">
            {agent.activeModel}
          </Badge>
        )}
        {sessionCount > 0 && (
          <Badge variant="success" size="sm">
            {sessionCount} {sessionCount === 1 ? "session" : "sessions"}
          </Badge>
        )}
      </div>

      {(agent.activeProjects?.length ?? 0) > 0 && (
        <div className="obs-card-meta" style={{ fontSize: "0.75rem" }}>
          Project: <span className="obs-mono">{agent.activeProjects?.join(", ")}</span>
        </div>
      )}

      <div className="obs-agent-chips">
        <Badge variant={agent.skillSynced ? "success" : "default"} size="sm">
          skill:{agent.skillSynced ? "ok" : "-"}
        </Badge>
        <Badge variant={agent.steeringSynced ? "success" : "default"} size="sm">
          steering:{agent.steeringSynced ? "ok" : "-"}
        </Badge>
        <Badge variant={agent.mcpConfigured ? "success" : "default"} size="sm">
          mcp:{agent.mcpConfigured ? "ok" : "-"}
        </Badge>
      </div>
    </div>
  );
}

export function AgentTelemetryBoard({
  ecosystem,
  sessions,
  swarmMembers = [],
  busy = false,
  onRefresh,
  onAction,
}: Props) {
  const [filter, setFilter] = useState<TelemetryFilter>("all");
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();

  const handleSyncAll = async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await taskOsFetch("/api/agents/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { syncedCount?: number };
      setSyncNote(`Synced ${data.syncedCount ?? 0} skill/steering/MCP targets.`);
      onRefresh?.();
    } catch (err) {
      setSyncNote(`Sync failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncing(false);
    }
  };

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (filter === "live" && s.status !== "working" && s.status !== "active") return false;
      if (filter === "ide" && s.category !== "ide") return false;
      if (filter === "cli" && s.category !== "cli") return false;
      if (filter === "orchestrator" && s.category !== "orchestrator") return false;
      if (!needle) return true;
      return (
        s.agentName.toLowerCase().includes(needle) ||
        s.agentId.toLowerCase().includes(needle) ||
        s.sessionId.toLowerCase().includes(needle) ||
        (s.model?.toLowerCase().includes(needle) ?? false) ||
        (s.projectName?.toLowerCase().includes(needle) ?? false) ||
        (s.taskCode?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [sessions, filter, needle]);

  const filteredEcosystem = useMemo(() => {
    return ecosystem.filter((a) => {
      if (filter === "live" && !a.running) return false;
      if (filter === "installed" && !a.installed) return false;
      if (filter === "ide" && a.category !== "ide") return false;
      if (filter === "cli" && a.category !== "cli") return false;
      if (filter === "orchestrator" && a.category !== "orchestrator") return false;
      if (!needle) return true;
      return (
        a.name.toLowerCase().includes(needle) ||
        a.id.toLowerCase().includes(needle) ||
        (a.activeModel?.toLowerCase().includes(needle) ?? false) ||
        (a.activeProjects?.some((p) => p.toLowerCase().includes(needle)) ?? false)
      );
    });
  }, [ecosystem, filter, needle]);

  return (
    <div className="obs-telemetry-root">
      <HeroStrip ecosystem={ecosystem} sessions={sessions} />

      <div className="obs-telemetry-toolbar">
        <div className="obs-telemetry-filters" role="group" aria-label="Filter coding agents">
          {FILTER_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              size="sm"
              variant={filter === opt.id ? "default" : "outline"}
              onClick={() => setFilter(opt.id)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        <div className="obs-telemetry-search" style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari crayon, model, kelas, sesi..."
            aria-label="Search coding agents, models, projects, or sessions"
          />
          <Button size="sm" variant="outline" disabled={syncing} onClick={() => void handleSyncAll()}>
            {syncing ? "Lagi nyinkronin..." : "Bagi Buku & Skill"}
          </Button>
        </div>
      </div>

      {syncNote && (
        <div className="obs-card-meta" role="status" aria-live="polite">
          {syncNote}
        </div>
      )}

      <Panel
        title={`Crayon yang Lagi Aktif (${filteredSessions.length})`}
        description="Pantau agen mana yang lagi mewarnai, pakai model apa, dan pegang halaman mana"
        surface="default"
        frame="scuffed"
      >
        {filteredSessions.length === 0 ? (
          <EmptyState
            title="Belum ada crayon yang nyoret"
            description="Buka Qoder, WorkBuddy AI, Magpie, T3 Code, Claude, Codex, atau kirim heartbeat TaskOS biar kelihatan di sini."
          />
        ) : (
          <div className="obs-session-grid">
            {filteredSessions.map((session) => {
              const matchedMember = swarmMembers.find(
                (m) =>
                  `swarm-${m.name}` === session.sessionId ||
                  (session.taskCode && m.task_code === session.taskCode),
              );
              return (
                <SessionCard
                  key={session.id}
                  session={session}
                  swarmMember={matchedMember}
                  busy={busy}
                  onSelectProject={(proj) => setQuery(proj)}
                  onAction={onAction}
                />
              );
            })}
          </div>
        )}
      </Panel>

      <Panel
        title={`Daftar Kotak 24 Crayon (${filteredEcosystem.filter((a) => a.installed).length}/${filteredEcosystem.length} ketemu)`}
        description="Semua IDE, CLI & orkestrator di PC kamu yang otomatis terabsen ke WorkGraph + Swarm"
        surface="default"
        frame="line"
      >
        {filteredEcosystem.length === 0 ? (
          <EmptyState title="Gak ada crayon yang cocok" description="Coba ganti tombol filter atau kata pencariannya." />
        ) : (
          <div className="obs-grid-3">
            {filteredEcosystem.map((agent) => (
              <AgentEcosystemCard key={agent.id} agent={agent} />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
