import { useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Input } from "@moonwitness/ui/components/input";
import { KanbanBoard, type KanbanColumn } from "@moonwitness/ui/components/kanban-board";
import { LogConsole, type LogConsoleEntry } from "@moonwitness/ui/components/log-console";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill, type StatusPillVariant } from "@moonwitness/ui/components/status-pill";
import type { ObservatoryPlanSnapshot, SwarmSnapshot } from "../types";
import { SwarmThreads } from "./SwarmThreads";
import "./../styles/swarm.css";

interface Props {
  readonly swarm: SwarmSnapshot;
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly onRefresh: () => void;
}

const BUILTIN_RUNTIMES = ["auto", "universal-ai", "mcp-host", "claude", "codex", "gemini", "opencode", "kiro", "xkcode", "qoder", "aider", "rocksoul"] as const;

function stateVariant(state: string) {
  if (state === "working") return "cyan";
  if (state === "waiting") return "success";
  if (state === "errored" || state === "killed") return "destructive";
  return "default";
}

function statePillVariant(state: string): StatusPillVariant {
  if (state === "working") return "live";
  if (state === "waiting") return "ready";
  if (state === "errored" || state === "killed") return "offline-svc";
  return "absent";
}

function messageLevel(kind: string): LogConsoleEntry["level"] {
  if (kind === "stall" || kind === "stalled" || kind === "warn") return "warn";
  if (kind === "error" || kind === "errored") return "error";
  return "info";
}

function messageSource(text: string): LogConsoleEntry["source"] {
  const lower = text.toLowerCase();
  if (lower.includes("verify") || lower.includes("proof")) return "mcp";
  if (lower.includes("claim") || lower.includes("lease") || lower.includes("swarm")) return "mesh";
  return "webview";
}

function readErrorMessage(text: string, status: number): string {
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

export function SwarmView({ swarm, plan, onRefresh }: Props) {
  const [workerName, setWorkerName] = useState("");
  const [taskCode, setTaskCode] = useState("");
  const [runtime, setRuntime] = useState<string>("auto");
  const [customRuntime, setCustomRuntime] = useState<string>("");
  const [messageText, setMessageText] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const stalled = useMemo(() => new Set(swarm.stalledMembers), [swarm.stalledMembers]);

  const postAction = async (label: string, url: string, payload?: unknown) => {
    setBusy(true);
    setActionResult(null);
    setActionError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : "{}",
      });
      const text = await response.text();
      if (!response.ok) {
        setActionError(`${label} failed: ${readErrorMessage(text, response.status)}`);
        return;
      }
      setActionResult(`${label} succeeded.`);
      onRefresh();
    } catch (error) {
      setActionError(`${label} failed: ${error instanceof Error ? error.message : "network error"}`);
    } finally {
      setBusy(false);
    }
  };

  const logEntries: readonly LogConsoleEntry[] = [...swarm.messages].reverse().map((message) => ({
    id: `board-${message.seq}`,
    timestamp: message.created_at,
    level: messageLevel(message.kind),
    source: messageSource(message.text),
    message: `@${message.agent} ${message.text}`,
    detail: message.task_code ? `task ${message.task_code}; kind ${message.kind}` : `kind ${message.kind}`,
  }));

  const memberColumns: readonly KanbanColumn[] = [
    {
      id: "active",
      title: "Active workers",
      count: swarm.members.filter((m) => m.state === "working" && !stalled.has(m.name)).length,
      cards: swarm.members
        .filter((m) => m.state === "working" && !stalled.has(m.name))
        .map((m) => ({ id: `active:${m.name}`, title: `@${m.name}`, detail: `${m.runtime} · ${m.task_code || "general"}` })),
      emptyState: "No active workers.",
    },
    {
      id: "waiting",
      title: "Waiting",
      count: swarm.members.filter((m) => m.state === "waiting" && !stalled.has(m.name)).length,
      cards: swarm.members
        .filter((m) => m.state === "waiting" && !stalled.has(m.name))
        .map((m) => ({ id: `waiting:${m.name}`, title: `@${m.name}`, detail: `${m.runtime} · read #${m.last_read_seq}` })),
      emptyState: "No waiting workers.",
    },
    {
      id: "stalled",
      title: "Stalled or failed",
      count: swarm.members.filter((m) => stalled.has(m.name) || m.state === "errored" || m.state === "killed").length,
      cards: swarm.members
        .filter((m) => stalled.has(m.name) || m.state === "errored" || m.state === "killed")
        .map((m) => ({ id: `stalled:${m.name}`, title: `@${m.name}`, detail: `${m.state} · ${m.task_code || "general"}` })),
      emptyState: "No stalled workers.",
    },
  ];

  return (
    <div className="obs-swarm-view" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={swarm.session?.title ?? "Universal WorkGraph Swarm"}
        description={`Session: ${swarm.session?.swarm_id ?? "default"} · Head #${swarm.head} · Threads: ${swarm.threads.length} · Stalled: ${swarm.stalledMembers.length}`}
        surface="default"
        frame="scuffed"
        actions={
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void postAction("Stall monitor", "/api/swarm/monitor")}>
              Run Stall Monitor
            </Button>
            {!swarm.session && plan && (
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => void postAction("Init swarm", "/api/swarm/title", { title: plan.title, planId: plan.planId })}
              >
                Init Plan Swarm
              </Button>
            )}
          </div>
        }
      >
        {actionError && <div className="obs-swarm-action-error" role="alert">{actionError}</div>}
        {actionResult && <div className="obs-swarm-action-result" role="status">{actionResult}</div>}

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginBottom: "0.85rem" }}>
          <Input
            style={{ width: "170px" }}
            placeholder="Worker name..."
            value={workerName}
            onChange={(e) => setWorkerName(e.target.value)}
          />
          <select className="obs-select" value={taskCode} onChange={(e) => setTaskCode(e.target.value)}>
            <option value="">Role / General</option>
            {(plan?.tasks ?? []).filter((t) => t.status !== "done").map((t) => (
              <option key={t.code} value={t.code}>{t.code} ({t.status})</option>
            ))}
          </select>
          <select className="obs-select" value={runtime} onChange={(e) => setRuntime(e.target.value)}>
            {BUILTIN_RUNTIMES.map((rt) => (
              <option key={rt} value={rt}>{rt}</option>
            ))}
            <option value="__custom__">custom runtime...</option>
          </select>
          {runtime === "__custom__" && (
            <Input
              style={{ width: "145px" }}
              placeholder="CLI / runtime id..."
              value={customRuntime}
              onChange={(e) => setCustomRuntime(e.target.value)}
            />
          )}
          <Button
            size="sm"
            variant="default"
            disabled={busy || !workerName.trim()}
            onClick={() => {
              const name = workerName.trim();
              const chosenRuntime = runtime === "__custom__" ? (customRuntime.trim() || "auto") : runtime;
              setWorkerName("");
              void postAction("Add worker", "/api/swarm/add", {
                name,
                planId: plan?.planId,
                taskCode: taskCode || undefined,
                runtime: chosenRuntime,
                spawn: false,
              });
            }}
          >
            Add Worker & Brief
          </Button>
        </div>

        {swarm.members.length === 0 ? (
          <EmptyState
            title="No swarm members registered"
            description={"Run `plan-taskos swarm title '...'` or add a worker above."}
            headingLevel={3}
          />
        ) : (
          <>
            <KanbanBoard columns={memberColumns} aria-label="Swarm worker lanes" />
            <div className="obs-grid-3" style={{ marginTop: "1rem" }}>
              {swarm.members.map((m) => (
                <div key={m.name} className="obs-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                    <strong className="obs-code-tag">@{m.name}</strong>
                    <StatusPill
                      variant={stalled.has(m.name) ? "dirty" : statePillVariant(m.state)}
                      size="sm"
                      pulse={m.state === "working" && !stalled.has(m.name)}
                    >
                      {stalled.has(m.name) ? "stalled" : m.state}
                    </StatusPill>
                  </div>
                  <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginTop: "0.4rem" }}>
                    <Badge variant="magenta" size="sm">{m.runtime}</Badge>
                    <Badge variant={stateVariant(m.state)} size="sm">{m.role}</Badge>
                    {m.task_code && <Badge variant="primary" size="sm">{m.task_code}</Badge>}
                  </div>
                  <div className="obs-card-meta" style={{ marginTop: "0.45rem" }}>
                    read #{m.last_read_seq} · post #{m.last_post_seq} · {m.model}
                  </div>
                  {m.state !== "killed" && (
                    <div style={{ marginTop: "0.5rem" }}>
                      <Button size="xs" variant="destructive" disabled={busy} onClick={() => void postAction("Kill worker", "/api/swarm/kill", { name: m.name })}>
                        Kill
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>

      <SwarmThreads swarm={swarm} />

      <Panel
        title={`Swarm Blackboard (${swarm.messages.length} shown · head #${swarm.head})`}
        description="Shared vendor-neutral blackboard across all CLIs and IDEs."
        surface="default"
        frame="line"
      >
        <form
          style={{ display: "flex", gap: "0.5rem", marginBottom: "0.85rem" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!messageText.trim()) return;
            const txt = messageText.trim();
            setMessageText("");
            void postAction("Post message", "/api/swarm/post", { agent: "owner", text: txt });
          }}
        >
          <Input
            placeholder="Post message to swarm board (e.g. @all status check or @worker verify)..."
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
          />
          <Button size="sm" variant="default" type="submit" disabled={busy || !messageText.trim()}>
            Post #seq
          </Button>
        </form>

        <LogConsole
          entries={logEntries}
          title="Blackboard entries"
          description="Recent swarm messages from the live snapshot."
          emptyMessage="Board is empty."
        />
      </Panel>
    </div>
  );
}
