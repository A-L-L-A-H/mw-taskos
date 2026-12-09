import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { StatusPill, type StatusPillVariant } from "@moonwitness/ui/components/status-pill";
import type { AgentEcosystemEntry, DetectedProcessAgent } from "../../types";

interface Props {
  readonly agents: readonly DetectedProcessAgent[];
  readonly ecosystem: readonly AgentEcosystemEntry[];
}

const ECOSYSTEM_STATES: readonly {
  readonly label: string;
  readonly variant: StatusPillVariant;
}[] = [
  { label: "RUNNING", variant: "live" },
  { label: "INSTALLED", variant: "ready" },
  { label: "ABSENT", variant: "absent" },
];

function ecosystemState(entry: AgentEcosystemEntry) {
  if (entry.running) return ECOSYSTEM_STATES[0];
  if (entry.installed) return ECOSYSTEM_STATES[1];
  return ECOSYSTEM_STATES[2];
}

function SyncBadge({ name, value }: { readonly name: string; readonly value: boolean }) {
  return (
    <Badge variant={value ? "success" : "default"} size="sm">
      {name}:{value ? "ok" : "-"}
    </Badge>
  );
}

function EcosystemCard({ entry }: { readonly entry: AgentEcosystemEntry }) {
  const state = ecosystemState(entry);
  const label = entry.running ? `RUNNING (${entry.processCount})` : state.label;
  return (
    <div
      key={entry.id}
      className="obs-agent-card"
      data-installed={entry.installed}
      data-running={entry.running}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong>{entry.name}</strong>
        <StatusPill variant={state.variant} size="sm" pulse={entry.running}>
          {label}
        </StatusPill>
      </div>
      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
        <SyncBadge name="skill" value={entry.skillSynced} />
        <SyncBadge name="steering" value={entry.steeringSynced} />
        <SyncBadge name="mcp" value={entry.mcpConfigured} />
      </div>
    </div>
  );
}

function ProcessCard({ agent }: { readonly agent: DetectedProcessAgent }) {
  return (
    <div key={agent.id} className="obs-agent-card" data-running>
      <strong>{agent.name}</strong>
      <Badge variant="cyan" size="sm">{agent.processCount} process(es)</Badge>
    </div>
  );
}

export function OperationsAgentCards({ agents, ecosystem }: Props) {
  const t = useT();
  if (agents.length === 0 && ecosystem.length === 0) {
    return (
      <EmptyState
        title={t("legacy.noAgentsDetected")}
        description={t("legacy.noLocalAgentProcessOrEcosystem")}
        headingLevel={3}
      />
    );
  }
  return (
    <div className="obs-grid-3">
      {ecosystem.map((entry) => <EcosystemCard key={entry.id} entry={entry} />)}
      {agents.map((agent) => <ProcessCard key={agent.id} agent={agent} />)}
    </div>
  );
}
