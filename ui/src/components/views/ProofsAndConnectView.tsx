import { Badge } from "@moonwitness/ui/components/badge";
import { CopyButton } from "@moonwitness/ui/components/copy-button";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { EpisodeRow, ProofRow } from "../../types";

interface Props {
  readonly proofs: readonly ProofRow[];
  readonly episodes: readonly EpisodeRow[];
  readonly repoRoot: string;
  readonly serverUrl: string;
}

function ProofList({ proofs }: Pick<Props, "proofs">) {
  return (
    <Panel
      title={`DAG-Merkle Proofs (${proofs.length})`}
      description="Cryptographic task completion ledger"
      surface="default"
    >
      <div className="obs-list">
        {proofs.length === 0 ? (
          <span className="obs-card-meta">No proof envelopes sealed yet.</span>
        ) : (
          proofs.map((proof) => (
            <div key={proof.envelope_sha256} className="obs-row">
              <div>
                <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                  <StatusPill variant="clean" size="sm">{proof.task_code}</StatusPill>
                  <span className="obs-mono">{proof.plan_id}</span>
                </div>
                <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
                  {proof.envelope_sha256.slice(0, 24)}...
                </div>
              </div>
              <span className="obs-card-meta">{proof.recorded_at.slice(11, 19)}Z</span>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}

function EpisodeList({ episodes }: Pick<Props, "episodes">) {
  return (
    <Panel
      title={`Episodic Memory & Pitfalls (${episodes.length})`}
      description="Failure reasons & fixes stored in SQLite Brain"
      surface="default"
    >
      <div className="obs-list">
        {episodes.length === 0 ? (
          <span className="obs-card-meta">No failure or fix episodes recorded.</span>
        ) : (
          episodes.map((episode, idx) => (
            <div key={`${episode.recorded_at}-${idx}`} className="obs-row">
              <div>
                <StatusPill variant={episode.kind === "fix" ? "clean" : "dirty"} size="sm">
                  {episode.kind}
                </StatusPill>
                <div className="obs-card-title">{episode.summary_redacted}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}

function ConfigBlock({ title, value, label }: { title: string; value: string; label: string }) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong className="obs-mono">{title}</strong>
        <CopyButton value={value} label={label} size="xs" />
      </div>
      <pre className="obs-pre">{value}</pre>
    </div>
  );
}

function buildMcpSnippet(repoRoot: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "plan-taskos": {
          command: "plan-taskos",
          args: ["mcp", "--allow-write", "--repo", repoRoot],
        },
      },
    },
    null,
    2,
  );
}

function buildSwarmCmd(repoRoot: string): string {
  return [
    `plan-taskos swarm title "Feature Sprint" --repo "${repoRoot}"`,
    `plan-taskos swarm add worker-1 --task T01 --runtime auto --repo "${repoRoot}"`,
    'plan-taskos swarm post --agent coordinator "@all start wave"',
  ].join("\n");
}

export function ProofsAndConnectView({ proofs, episodes, repoRoot, serverUrl }: Props) {
  const mcpSnippet = buildMcpSnippet(repoRoot);
  const swarmCmd = buildSwarmCmd(repoRoot);
  const setupCmd = "plan-taskos setup\nplan-taskos service status\nplan-taskos service print-systemd";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div className="obs-grid-2">
        <ProofList proofs={proofs} />
        <EpisodeList episodes={episodes} />
      </div>
      <Panel
        title="Universal Swarm, Skill Templates & Agent Connect (Any Vendor)"
        description={
          "Auto-provisions detected agents (~/.agents, ~/.gemini, ~/.claude, ~/.codex, " +
          "~/.kiro, ~/.xkcode, ~/.qoder, etc.) via `plan-taskos setup`"
        }
        surface="default"
        frame="scuffed"
      >
        <div className="obs-grid-2">
          <ConfigBlock
            title="Standard MCP Config (Any Compatible Client)"
            value={mcpSnippet}
            label="Copy MCP"
          />
          <ConfigBlock
            title={`Universal Swarm & Setup CLI (${serverUrl})`}
            value={swarmCmd}
            label="Copy Swarm"
          />
        </div>
        <pre className="obs-pre">{setupCmd}</pre>
      </Panel>
    </div>
  );
}
