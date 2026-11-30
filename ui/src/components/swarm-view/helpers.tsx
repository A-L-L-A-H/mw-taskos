import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { KanbanBoard, type KanbanColumn } from "@moonwitness/ui/components/kanban-board";
import { LogConsole, type LogConsoleEntry } from "@moonwitness/ui/components/log-console";
import { StatusPill, type StatusPillVariant } from "@moonwitness/ui/components/status-pill";
import type { SwarmSnapshot } from "../../types";
import "../../styles/swarm.css";

export const BUILTIN_RUNTIMES = [
  "auto", "universal-ai", "mcp-host", "claude", "codex", "gemini",
  "opencode", "kiro", "xkcode", "qoder", "aider", "rocksoul",
] as const;

export type PostAction = (label: string, url: string, payload?: unknown) => void;

/** How recently a swarm member was seen. Drives the heartbeat dot in `WorkerCard`. */
export type Freshness = "fresh" | "warm" | "stale";

const FRESH_WINDOW_MS = 60_000;
const WARM_WINDOW_MS = 300_000;

/**
 * Classify member liveness from `last_active_at`.
 * Unparseable timestamps degrade to `stale` rather than throwing.
 */
export function freshnessOf(lastActiveAt: string, now = Date.now()): Freshness {
  const last = Date.parse(lastActiveAt);
  if (Number.isNaN(last)) return "stale";
  const age = now - last;
  if (age < FRESH_WINDOW_MS) return "fresh";
  if (age < WARM_WINDOW_MS) return "warm";
  return "stale";
}

export function stateVariant(state: string) {
  if (state === "working") return "cyan";
  if (state === "waiting") return "success";
  if (state === "errored" || state === "killed") return "destructive";
  return "default";
}

export function statePillVariant(state: string): StatusPillVariant {
  if (state === "working") return "live";
  if (state === "waiting") return "ready";
  if (state === "errored" || state === "killed") return "offline-svc";
  return "absent";
}

export function messageLevel(kind: string): LogConsoleEntry["level"] {
  if (kind === "stall" || kind === "stalled" || kind === "warn") return "warn";
  if (kind === "error" || kind === "errored") return "error";
  return "info";
}

export function messageSource(text: string): LogConsoleEntry["source"] {
  const lower = text.toLowerCase();
  if (lower.includes("verify") || lower.includes("proof")) return "mcp";
  if (lower.includes("claim") || lower.includes("lease") || lower.includes("swarm")) return "mesh";
  return "webview";
}

export function readErrorMessage(text: string, status: number): string {
  const trimmed = text.trim();
  if (trimmed === "") return `Request failed with HTTP ${status}.`;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && "error" in parsed) {
      const value = (parsed as { error?: unknown }).error;
      if (typeof value === "string" && value.trim() !== "") return value;
    }
  } catch {
    // The server does not always return JSON.
  }
  return trimmed.slice(0, 240);
}

export function buildLogEntries(swarm: SwarmSnapshot): readonly LogConsoleEntry[] {
  return [...swarm.messages].reverse().map((message) => ({
    id: `board-${message.seq}`,
    timestamp: message.created_at,
    level: messageLevel(message.kind),
    source: messageSource(message.text),
    message: `@${message.agent} ${message.text}`,
    detail: message.task_code
      ? `task ${message.task_code}; kind ${message.kind}`
      : `kind ${message.kind}`,
  }));
}

export function buildMemberColumns(
  swarm: SwarmSnapshot,
  stalled: ReadonlySet<string>,
): readonly KanbanColumn[] {
  const active = swarm.members.filter(
    (m) => m.state === "working" && !stalled.has(m.name),
  );
  const waiting = swarm.members.filter(
    (m) => m.state === "waiting" && !stalled.has(m.name),
  );
  const failed = swarm.members.filter(
    (m) => stalled.has(m.name) || m.state === "errored" || m.state === "killed",
  );
  return [
    {
      id: "active",
      title: "Active workers",
      count: active.length,
      cards: active.map((m) => ({
        id: `active:${m.name}`,
        title: `@${m.name}`,
        detail: `${m.runtime} · ${m.task_code || "general"}`,
      })),
      emptyState: "No active workers.",
    },
    {
      id: "waiting",
      title: "Waiting",
      count: waiting.length,
      cards: waiting.map((m) => ({
        id: `waiting:${m.name}`,
        title: `@${m.name}`,
        detail: `${m.runtime} · read #${m.last_read_seq}`,
      })),
      emptyState: "No waiting workers.",
    },
    {
      id: "stalled",
      title: "Stalled or failed",
      count: failed.length,
      cards: failed.map((m) => ({
        id: `stalled:${m.name}`,
        title: `@${m.name}`,
        detail: `${m.state} · ${m.task_code || "general"}`,
      })),
      emptyState: "No stalled workers.",
    },
  ];
}

export function SwarmEmptyMembers() {
  return (
    <EmptyState
      title="No swarm members registered"
      description={"Run `plan-taskos swarm title '...'` or add a worker above."}
      headingLevel={3}
    />
  );
}

export function WorkerCard({
  member,
  stalled,
  busy,
  onKill,
}: {
  member: SwarmSnapshot["members"][number];
  stalled: boolean;
  busy: boolean;
  onKill: () => void;
}) {
  return (
    <div className="obs-card" data-freshness={freshnessOf(member.last_active_at)}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.4rem",
          flexWrap: "wrap",
        }}
      >
        <span className="obs-card-identity">
          <span className="obs-agent-dot" aria-hidden="true" />
          <strong className="obs-code-tag">@{member.name}</strong>
        </span>
        <StatusPill
          variant={stalled ? "dirty" : statePillVariant(member.state)}
          size="sm"
          pulse={member.state === "working" && !stalled}
        >
          {stalled ? "stalled" : member.state}
        </StatusPill>
      </div>
      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginTop: "0.4rem" }}>
        <Badge variant="magenta" size="sm">{member.runtime}</Badge>
        <Badge variant={stateVariant(member.state)} size="sm">{member.role}</Badge>
        {member.task_code && <Badge variant="primary" size="sm">{member.task_code}</Badge>}
      </div>
      <div className="obs-card-meta" style={{ marginTop: "0.45rem" }}>
        read #{member.last_read_seq} · post #{member.last_post_seq} · {member.model}
      </div>
      {member.state !== "killed" && (
        <div style={{ marginTop: "0.5rem" }}>
          <Button
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={onKill}
          >
            Kill
          </Button>
        </div>
      )}
    </div>
  );
}

export function WorkerGrid({
  swarm,
  stalled,
  busy,
  onKill,
}: {
  swarm: SwarmSnapshot;
  stalled: ReadonlySet<string>;
  busy: boolean;
  onKill: (name: string) => void;
}) {
  return (
    <div className="obs-grid-3" style={{ marginTop: "1rem" }}>
      {swarm.members.map((m) => (
        <WorkerCard
          key={m.name}
          member={m}
          stalled={stalled.has(m.name)}
          busy={busy}
          onKill={() => onKill(m.name)}
        />
      ))}
    </div>
  );
}

export function BoardContent({
  swarm,
  stalled,
  busy,
  columns,
  onKill,
}: {
  swarm: SwarmSnapshot;
  stalled: ReadonlySet<string>;
  busy: boolean;
  columns: readonly KanbanColumn[];
  onKill: (name: string) => void;
}) {
  if (swarm.members.length === 0) return <SwarmEmptyMembers />;
  return (
    <>
      <KanbanBoard columns={columns} aria-label="Swarm worker lanes" />
      <WorkerGrid swarm={swarm} stalled={stalled} busy={busy} onKill={onKill} />
    </>
  );
}

export function LogConsolePanel({
  swarm,
  entries,
}: {
  swarm: SwarmSnapshot;
  entries: readonly LogConsoleEntry[];
}) {
  return (
    <LogConsole
      entries={entries}
      title="Blackboard entries"
      description="Recent swarm messages from the live snapshot."
      emptyMessage="Board is empty."
    />
  );
}
