import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import "../../styles/agent-telemetry.css";
import type {
  AgentEcosystemEntry,
  AgentSessionTelemetry,
  DiscoveredService,
  ServiceSample,
  SwarmMemberRow,
  WorkspaceRepoState,
} from "../../types";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import { AgentTelemetryBoard } from "../panels/AgentTelemetryBoard";
import { ServiceHealthChart } from "../panels/ServiceHealthChart";

interface Props {
  readonly services: readonly DiscoveredService[];
  readonly repos: readonly WorkspaceRepoState[];
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly agentSessions?: readonly AgentSessionTelemetry[];
  readonly swarmMembers?: readonly SwarmMemberRow[];
  readonly serviceSamples: readonly ServiceSample[];
  readonly busy?: boolean;
  readonly onRefresh?: () => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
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
      title={`Radar Mesin Lokal (${onlineCount}/${services.length} nyala)`}
      description="Absen otomatis 127.0.0.1 ke RockSoul, MoonWitness daemon, Ollama, dan Verdaccio"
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
        {clean ? "BERSIH" : `${repo.dirtyCount} nyoret`}
      </StatusPill>
    </div>
  );
}

function RepoPanel({ repos }: Pick<Props, "repos">) {
  const dirtyRepos = repos.filter((repo) => repo.dirtyCount > 0).length;
  return (
    <Panel
      title={`Radar Meja Git (${repos.length} kelas, ${dirtyRepos} lagi dicoret)`}
      description="Pantau cabang Git & perubahan belum di-commit di semua repo yang ketemu"
      surface="default"
      frame="line"
    >
      <div className="obs-list">
        {repos.map((repo) => <RepoRow key={repo.name} repo={repo} />)}
      </div>
    </Panel>
  );
}

export function RadarView({
  services,
  repos,
  ecosystem,
  agentSessions = [],
  swarmMembers = [],
  serviceSamples,
  busy = false,
  onRefresh,
  onAction,
}: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <AgentTelemetryBoard
        ecosystem={ecosystem}
        sessions={agentSessions}
        swarmMembers={swarmMembers}
        busy={busy}
        onRefresh={onRefresh}
        onAction={onAction}
      />
      <ServiceHealthChart services={services} samples={serviceSamples} />
      <div className="obs-grid-2">
        <ServicePanel services={services} />
        <RepoPanel repos={repos} />
      </div>
    </div>
  );
}
