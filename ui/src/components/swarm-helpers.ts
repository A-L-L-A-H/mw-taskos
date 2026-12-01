import type { LogConsoleEntry } from "@moonwitness/ui/components/log-console";
import type { StatusPillVariant } from "@moonwitness/ui/components/status-pill";
import type { SwarmMemberRow, SwarmSnapshot, SwarmThreadRow, SwarmMessageRow } from "../types";

interface ThreadView {
  readonly thread: SwarmThreadRow;
  readonly names: readonly string[];
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
}

export function parseMembers(raw: string): readonly string[] {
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

export function memberStateVariant(state: string): StatusPillVariant {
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

export function buildThreadViews(swarm: SwarmSnapshot): readonly ThreadView[] {
  const memberByName = new Map(swarm.members.map((member) => [member.name, member] as const));
  return swarm.threads.map((thread) => {
    const names = parseMembers(thread.members_json);
    const members = names
      .map((name) => memberByName.get(name))
      .filter((member): member is SwarmMemberRow => Boolean(member));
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


export function toLogEntries(view: ThreadView): readonly LogConsoleEntry[] {
  const { thread, messages } = view;
  return messages.map((message) => ({
    id: `thread-${thread.thread_id}-${message.seq}`,
    timestamp: message.created_at,
    level: messageLevel(message.kind),
    source: messageSource(message.text),
    message: `@${message.agent} ${message.text}`,
    detail: message.task_code
      ? `task ${message.task_code}; kind ${message.kind}`
      : `kind ${message.kind}`,
  }));
}
