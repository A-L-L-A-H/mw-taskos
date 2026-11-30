import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import telemetryInk from "@moonwitness/assets/illustrations/telemetry-pack/ai-idle-ink.png";
import telemetryRough from "@moonwitness/assets/illustrations/telemetry-pack/ai-idle-rough-pencil.png";
import type {
  AgentEcosystemEntry,
  DiscoveredService,
  ServiceSample,
  WorkspaceRepoState,
} from "../types";
import { ServiceHealthChart } from "./ServiceHealthChart";

interface Props {
  readonly services: readonly DiscoveredService[];
  readonly repos: readonly WorkspaceRepoState[];
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly serviceSamples: readonly ServiceSample[];
}

function TelemetryPanel() {
  return (
    <Panel
      title="Telemetry signal"
      description="Local PNG telemetry, bundled from the MoonWitness asset pack"
      surface="default"
      frame="line"
    >
      <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
        <img src={telemetryInk} width={256} height={256} alt="Ink illustration of an idle AI telemetry signal" />
        <img
          src={telemetryRough}
          width={256}
          height={256}
          alt="Rough pencil illustration of an idle AI telemetry signal"
        />
        <div>
          <strong>AI idle / local assets</strong>
          <div className="obs-card-meta">Ink and rough-pencil variants, 256px</div>
        </div>
      </div>
    </Panel>
  );
}

function AgentCard({ agent }: { agent: AgentEcosystemEntry }) {
  const variant = agent.running ? "live" : agent.installed ? "ready" : "absent";
  const label = agent.running
    ? `LIVE (${agent.processCount})`
    : agent.installed ? "READY" : "ABSENT";
  return (
    <div className="obs-agent-card" data-installed={agent.installed} data-running={agent.running}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
        <strong>{agent.name}</strong>
        <StatusPill variant={variant} size="sm" pulse={agent.running}>
          {label}
        </StatusPill>
      </div>
      <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap" }}>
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

function AgentMatrix({ ecosystem }: Pick<Props, "ecosystem">) {
  const installedCount = ecosystem.filter((agent) => agent.installed).length;
  return (
    <Panel
      title={`Coding Agent Coverage Matrix (${installedCount}/${ecosystem.length} detected)`}
      description="Auto-detected IDEs, CLIs & orchestrators wired into universal WorkGraph + Swarm"
      surface="default"
      frame="scuffed"
    >
      <div className="obs-grid-3">
        {ecosystem.map((agent) => <AgentCard key={agent.id} agent={agent} />)}
      </div>
    </Panel>
  );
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

export function RadarView({ services, repos, ecosystem, serviceSamples }: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <TelemetryPanel />
      <AgentMatrix ecosystem={ecosystem} />
      <ServiceHealthChart services={services} samples={serviceSamples} />
      <div className="obs-grid-2">
        <ServicePanel services={services} />
        <RepoPanel repos={repos} />
      </div>
    </div>
  );
}
