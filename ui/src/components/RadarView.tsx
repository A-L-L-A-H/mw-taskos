import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import telemetryInk from "@moonwitness/assets/illustrations/telemetry-pack/ai-idle-ink.png";
import telemetryRough from "@moonwitness/assets/illustrations/telemetry-pack/ai-idle-rough-pencil.png";
import type { AgentEcosystemEntry, DiscoveredService, ServiceSample, WorkspaceRepoState } from "../types";
import { ServiceHealthChart } from "./ServiceHealthChart";

interface Props {
  readonly services: readonly DiscoveredService[];
  readonly repos: readonly WorkspaceRepoState[];
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly serviceSamples: readonly ServiceSample[];
}

export function RadarView({ services, repos, ecosystem, serviceSamples }: Props) {
  const onlineCount = services.filter((s) => s.online).length;
  const dirtyRepos = repos.filter((r) => r.dirtyCount > 0).length;
  const installedCount = ecosystem.filter((a) => a.installed).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title="Telemetry signal"
        description="Local PNG telemetry, bundled from the MoonWitness asset pack"
        surface="default"
        frame="line"
      >
        <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
          <img src={telemetryInk} width={256} height={256} alt="Ink illustration of an idle AI telemetry signal" />
          <img src={telemetryRough} width={256} height={256} alt="Rough pencil illustration of an idle AI telemetry signal" />
          <div>
            <strong>AI idle / local assets</strong>
            <div className="obs-card-meta">Ink and rough-pencil variants, 256px</div>
          </div>
        </div>
      </Panel>

      <Panel
        title={`Coding Agent Coverage Matrix (${installedCount}/${ecosystem.length} detected)`}
        description="Auto-detected IDEs, CLIs & orchestrators wired into universal WorkGraph + Swarm"
        surface="default"
        frame="scuffed"
      >
        <div className="obs-grid-3">
          {ecosystem.map((a) => (
            <div key={a.id} className="obs-agent-card" data-installed={a.installed} data-running={a.running}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                <strong>{a.name}</strong>
                <StatusPill variant={a.running ? "live" : a.installed ? "ready" : "absent"} size="sm" pulse={a.running}>
                  {a.running ? `LIVE (${a.processCount})` : a.installed ? "READY" : "ABSENT"}
                </StatusPill>
              </div>
              <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap" }}>
                <Badge variant={a.skillSynced ? "success" : "default"} size="sm">
                  skill:{a.skillSynced ? "ok" : "-"}
                </Badge>
                <Badge variant={a.steeringSynced ? "success" : "default"} size="sm">
                  steering:{a.steeringSynced ? "ok" : "-"}
                </Badge>
                <Badge variant={a.mcpConfigured ? "success" : "default"} size="sm">
                  mcp:{a.mcpConfigured ? "ok" : "-"}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <ServiceHealthChart services={services} samples={serviceSamples} />

      <div className="obs-grid-2">
        <Panel
          title={`Loopback Service Radar (${onlineCount}/${services.length} online)`}
          description="Zero-config 127.0.0.1 probe across RockSoul, MoonWitness daemons, Ollama, and Verdaccio"
          surface="default"
          frame="scuffed"
        >
          <div className="obs-list">
            {services.map((svc) => (
              <div key={svc.id} className="obs-row">
                <div>
                  <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
                    <StatusPill variant={svc.online ? "online" : "offline-svc"} size="sm" pulse={svc.online}>
                        {svc.online ? "ONLINE" : "OFFLINE"}
                      </StatusPill>
                    <strong>{svc.name}</strong>
                  </div>
                  <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
                    {svc.url} ({svc.latencyMs}ms)
                  </div>
                </div>
                {svc.online && (
                  <a className="obs-code-tag" href={svc.url} target="_blank" rel="noreferrer">
                    OPEN :{svc.port}
                  </a>
                )}
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          title={`Workspace Git Radar (${repos.length} repos, ${dirtyRepos} dirty)`}
          description="Live branch & uncommitted state across all auto-discovered repositories"
          surface="default"
          frame="line"
        >
          <div className="obs-list">
            {repos.map((r) => (
              <div key={r.name} className="obs-row">
                <div>
                  <strong className="obs-mono">{r.name}</strong>
                  <div className="obs-card-meta">{r.branch}</div>
                </div>
                <StatusPill variant={r.dirtyCount === 0 ? "clean" : "dirty"} size="sm" pulse={r.dirtyCount > 0}>
                  {r.dirtyCount === 0 ? "CLEAN" : `${r.dirtyCount} dirty`}
                </StatusPill>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
