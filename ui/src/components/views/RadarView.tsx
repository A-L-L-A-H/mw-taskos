import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import "../../styles/agent-telemetry.css";
import type {
  AgentEcosystemEntry,
  AgentSessionTelemetry,
  DiscoveredService,
  ServiceSample,
  WorkspaceRepoState,
} from "../../types";
import { AgentTelemetryBoard } from "../panels/AgentTelemetryBoard";
import { ServiceHealthChart } from "../panels/ServiceHealthChart";

interface Props {
  readonly services: readonly DiscoveredService[];
  readonly repos: readonly WorkspaceRepoState[];
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly agentSessions?: readonly AgentSessionTelemetry[];
  readonly serviceSamples: readonly ServiceSample[];
  readonly onRefresh?: () => void;
}

function ServiceRow({ service }: { service: DiscoveredService }) {
  return (
    <div className="obs-row">
      <div>
        <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
          <StatusPill variant={service.online ? "online" : "offline-svc"} size="sm" pulse={service.online}>
            {service.online ? "ONLINE" : "OFFLINE"}
          </StatusPill>
          <strong>{service.name}</strong>
        </div>
        <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
          {service.url} ({service.latencyMs}ms)
        </div>
      </div>
      {service.online && (
        <a className="obs-code-tag" href={service.url} target="_blank" rel="noreferrer">
          OPEN :{service.port}
        </a>
      )}
    </div>
  );
}

function ServicePanel({ services }: Pick<Props, "services">) {
  const onlineCount = services.filter((service) => service.online).length;
  return (
    <Panel
      title={`Loopback Service Radar (${onlineCount}/${services.length} online)`}
      description="Zero-config 127.0.0.1 probe across RockSoul, MoonWitness daemons, Ollama, and Verdaccio"
      surface="default"
      frame="scuffed"
    >
      <div className="obs-list">
        {services.map((service) => <ServiceRow key={service.id} service={service} />)}
      </div>
    </Panel>
  );
}

function RepoRow({ repo }: { repo: WorkspaceRepoState }) {
  const clean = repo.dirtyCount === 0;
  return (
    <div className="obs-row">
      <div>
        <strong className="obs-mono">{repo.name}</strong>
        <div className="obs-card-meta">{repo.branch}</div>
      </div>
      <StatusPill variant={clean ? "clean" : "dirty"} size="sm" pulse={!clean}>
        {clean ? "CLEAN" : `${repo.dirtyCount} dirty`}
      </StatusPill>
    </div>
  );
}

function RepoPanel({ repos }: Pick<Props, "repos">) {
  const dirtyRepos = repos.filter((repo) => repo.dirtyCount > 0).length;
  return (
    <Panel
      title={`Workspace Git Radar (${repos.length} repos, ${dirtyRepos} dirty)`}
      description="Live branch & uncommitted state across all auto-discovered repositories"
      surface="default"
      frame="line"
    >
      <div className="obs-list">
        {repos.map((repo) => <RepoRow key={repo.name} repo={repo} />)}
      </div>
    </Panel>
  );
}

export function RadarView({ services, repos, ecosystem, agentSessions = [], serviceSamples, onRefresh }: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <AgentTelemetryBoard ecosystem={ecosystem} sessions={agentSessions} onRefresh={onRefresh} />
      <ServiceHealthChart services={services} samples={serviceSamples} />
      <div className="obs-grid-2">
        <ServicePanel services={services} />
        <RepoPanel repos={repos} />
      </div>
    </div>
  );
}
