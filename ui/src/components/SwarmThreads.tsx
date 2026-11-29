import { useMemo } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@moonwitness/ui/components/accordion";
import { Badge } from "@moonwitness/ui/components/badge";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { LogConsole, type LogConsoleEntry } from "@moonwitness/ui/components/log-console";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@moonwitness/ui/components/sheet";
import { StatusPill, type StatusPillVariant } from "@moonwitness/ui/components/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@moonwitness/ui/components/table";
import type { SwarmMemberRow, SwarmMessageRow, SwarmSnapshot, SwarmThreadRow } from "../types";
import "./../styles/swarm.css";

interface Props {
  readonly swarm: SwarmSnapshot;
}

interface ThreadView {
  readonly thread: SwarmThreadRow;
  readonly names: readonly string[];
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
}

function parseMembers(raw: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.trim() !== ""))];
    }
    if (typeof parsed === "string" && parsed.trim() !== "") return [parsed];
    return [];
  } catch {
    return [];
  }
}

function memberStateVariant(state: string): StatusPillVariant {
  if (state === "working") return "live";
  if (state === "waiting") return "ready";
  if (state === "errored" || state === "killed" || state === "stalled") return "offline-svc";
  return "absent";
}

function messageLevel(kind: string): LogConsoleEntry["level"] {
  if (kind === "done" || kind === "ready") return "info";
  if (kind === "stall" || kind === "stalled" || kind === "warn") return "warn";
  return "info";
}

function messageSource(text: string): LogConsoleEntry["source"] {
  if (text.includes("verify")) return "mcp";
  if (text.includes("claim") || text.includes("lease")) return "mesh";
  return "webview";
}

function buildThreadViews(swarm: SwarmSnapshot): readonly ThreadView[] {
  const memberByName = new Map(swarm.members.map((member) => [member.name, member] as const));
  return swarm.threads.map((thread) => {
    const names = parseMembers(thread.members_json);
    const members = names.map((name) => memberByName.get(name)).filter((member): member is SwarmMemberRow => Boolean(member));
    const memberNames = new Set(names);
    const memberTaskCodes = new Set(members.map((member) => member.task_code).filter(Boolean));
    const threadId = thread.thread_id.toLowerCase();
    const title = thread.title.toLowerCase();
    const messages = swarm.messages.filter((message) => {
      const text = message.text.toLowerCase();
      return (
        memberNames.has(message.agent) ||
        (message.task_code !== "" && memberTaskCodes.has(message.task_code)) ||
        text.includes(threadId) ||
        (title !== "" && text.includes(title))
      );
    });
    return { thread, names, members, messages };
  });
}

export function SwarmThreads({ swarm }: Props) {
  const views = useMemo(() => buildThreadViews(swarm), [swarm]);
  const stalled = new Set(swarm.stalledMembers);

  if (swarm.threads.length === 0) {
    return (
      <EmptyState
        title="No swarm threads registered"
        description="Threads appear when `plan-taskos swarm thread` is used. Members and blackboard messages remain visible in Swarm View."
        headingLevel={3}
      />
    );
  }

  return (
    <section className="obs-swarm-threads" aria-label="Swarm threads">
      <div className="obs-card-meta" style={{ marginBottom: "0.75rem" }}>
        {views.length} thread{views.length === 1 ? "" : "s"} · {swarm.members.length} member
        {swarm.members.length === 1 ? "" : "s"} · head #{swarm.head}
      </div>

      <Accordion type="multiple" defaultValue={views.slice(0, 1).map((view) => view.thread.thread_id)}>
        {views.map(({ thread, names, members, messages }) => {
          const logEntries: readonly LogConsoleEntry[] = messages.map((message) => ({
            id: `thread-${thread.thread_id}-${message.seq}`,
            timestamp: message.created_at,
            level: messageLevel(message.kind),
            source: messageSource(message.text),
            message: `@${message.agent} ${message.text}`,
            detail: message.task_code ? `task ${message.task_code}; kind ${message.kind}` : `kind ${message.kind}`,
          }));

          return (
            <AccordionItem key={thread.thread_id} value={thread.thread_id}>
              <AccordionTrigger>
                <span className="obs-swarm-thread-title">
                  <strong>{thread.title || thread.thread_id}</strong>
                  <Badge variant={thread.status === "active" ? "cyan" : "default"} size="sm">{thread.status}</Badge>
                  <Badge variant="magenta" size="sm">{names.length} member(s)</Badge>
                  <Badge variant="default" size="sm">{messages.length} message(s)</Badge>
                </span>
              </AccordionTrigger>
              <AccordionContent>
                <p className="obs-card-meta">{thread.goal || "No goal recorded."}</p>

                {members.length === 0 ? (
                  <EmptyState
                    title="Thread has no registered members"
                    description={`members_json for ${thread.thread_id} contains no member that matches the live swarm registry.`}
                    headingLevel={4}
                  />
                ) : (
                  <Table scrollLabel={`Members of ${thread.title || thread.thread_id}`} density="compact">
                    <TableHead>
                      <TableRow>
                        <TableHeader>Member</TableHeader>
                        <TableHeader>Role</TableHeader>
                        <TableHeader>Runtime</TableHeader>
                        <TableHeader>Task</TableHeader>
                        <TableHeader>State</TableHeader>
                        <TableHeader>Last read</TableHeader>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {members.map((member) => (
                        <TableRow key={member.name}>
                          <TableCell className="obs-code-tag">@{member.name}</TableCell>
                          <TableCell>{member.role}</TableCell>
                          <TableCell>{member.runtime}</TableCell>
                          <TableCell className="obs-mono">{member.task_code || "—"}</TableCell>
                          <TableCell>
                            <StatusPill
                              variant={stalled.has(member.name) ? "dirty" : memberStateVariant(member.state)}
                              size="sm"
                              pulse={member.state === "working" && !stalled.has(member.name)}
                            >
                              {stalled.has(member.name) ? "stalled" : member.state}
                            </StatusPill>
                          </TableCell>
                          <TableCell className="obs-mono">#{member.last_read_seq}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                <LogConsole
                  entries={logEntries}
                  title={`Thread messages (${logEntries.length})`}
                  description="Blackboard messages linked by member, task code, thread id, or goal text."
                  emptyMessage="No blackboard messages linked to this thread."
                />

                <Sheet>
                  <SheetTrigger asChild>
                    <button type="button" className="mw-ui-button mw-ui-button--outline mw-ui-button--xs">
                      Open thread detail
                    </button>
                  </SheetTrigger>
                  <SheetContent side="right">
                    <SheetHeader>
                      <SheetTitle>{thread.title || thread.thread_id}</SheetTitle>
                      <SheetDescription>Thread identity and raw membership contract.</SheetDescription>
                    </SheetHeader>
                    <dl className="obs-swarm-thread-detail">
                      <dt>Thread ID</dt><dd className="obs-mono">{thread.thread_id}</dd>
                      <dt>Swarm ID</dt><dd className="obs-mono">{thread.swarm_id}</dd>
                      <dt>Status</dt><dd>{thread.status}</dd>
                      <dt>Updated</dt><dd className="obs-mono">{thread.updated_at}</dd>
                      <dt>Goal</dt><dd>{thread.goal || "—"}</dd>
                      <dt>members_json</dt><dd className="obs-mono">{thread.members_json}</dd>
                      <dt>Linked messages</dt><dd>{messages.length}</dd>
                    </dl>
                  </SheetContent>
                </Sheet>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </section>
  );
}
