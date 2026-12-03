/**
 * CLI Cross-Project Global Mesh command (`plan-taskos mesh <who|announce|post|read>`).
 */

import { basename } from "node:path";
import type { ParsedArgs } from "./cli.js";
import {
  announceMeshPresence,
  listMeshPresence,
  postMeshMessage,
  readMeshMessages,
  type MeshPresenceStatus,
} from "./mesh/index.js";

function out(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

export async function cmdMesh(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const sub = args.positional[0] ?? "who";
  const repoName = basename(repoRoot) || repoRoot;

  if (sub === "who") {
    const presence = await listMeshPresence({
      repoFilter: typeof args.flags.filter === "string" ? args.flags.filter : undefined,
      includeStale: args.flags.all === true,
    });
    if (json) {
      out({ ok: true, count: presence.length, presence }, true);
      return;
    }
    if (presence.length === 0) {
      out("(no active sessions on Global Mesh)", false);
      return;
    }
    const lines = presence.map(
      (p) =>
        `- [${p.status}] ${p.agent} (${p.runtime}) @ ${p.repoName} | files=[${p.activeFiles.join(", ")}] | ${p.lastSeenAt}`,
    );
    out(lines.join("\n"), false);
    return;
  }

  if (sub === "announce") {
    const agent = String(args.flags.agent ?? args.positional[1] ?? "cli-agent");
    const session = String(args.flags.session ?? `${agent}:${repoName}`);
    const filesRaw = typeof args.flags.files === "string" ? args.flags.files : "";
    const activeFiles = filesRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const entry = await announceMeshPresence({
      sessionId: session,
      agent,
      runtime: typeof args.flags.runtime === "string" ? args.flags.runtime : "cli",
      repoRoot,
      branch: typeof args.flags.branch === "string" ? args.flags.branch : "",
      status: (typeof args.flags.status === "string" ? args.flags.status : "working") as MeshPresenceStatus,
      activeFiles,
      taskUrn: typeof args.flags.task === "string" ? args.flags.task : "",
    });
    out(
      json
        ? { ok: true, presence: entry }
        : `mesh announced: ${entry.agent} (${entry.status}) @ ${entry.repoName}`,
      json,
    );
    return;
  }

  if (sub === "post") {
    const agent = String(args.flags.agent ?? "cli-agent");
    const channel = typeof args.flags.channel === "string" ? args.flags.channel : "global";
    const text = args.positional.slice(1).join(" ").trim() || String(args.flags.text ?? "").trim();
    if (!text) {
      throw new Error("mesh post requires message text");
    }
    const message = await postMeshMessage({
      channel,
      fromSession: String(args.flags.session ?? `${agent}:${repoName}`),
      fromAgent: agent,
      fromRepo: typeof args.flags.from === "string" ? args.flags.from : repoName,
      text,
    });
    out(
      json
        ? { ok: true, message }
        : `#${message.seq} [#${message.channel}] ${message.fromAgent}@${message.fromRepo}: ${message.text}`,
      json,
    );
    return;
  }

  if (sub === "read") {
    const channel = typeof args.flags.channel === "string" ? args.flags.channel : "*";
    const since = Number(args.flags.since ?? "0") || 0;
    const limit = Number(args.flags.limit ?? "30") || 30;
    const mentionsFor = typeof args.flags.mentions === "string" ? args.flags.mentions : undefined;
    const feed = await readMeshMessages({ channel, since, limit, mentionsFor });
    if (json) {
      out({ ok: true, ...feed }, true);
      return;
    }
    if (feed.messages.length === 0) {
      out(`(no mesh messages after #${since}; head=#${feed.head})`, false);
      return;
    }
    const lines = feed.messages.map(
      (m) => `#${m.seq} [#${m.channel}] ${m.fromAgent}@${m.fromRepo}: ${m.text}`,
    );
    out(lines.join("\n"), false);
    return;
  }

  if (sub === "wait") {
    const channel = typeof args.flags.channel === "string" ? args.flags.channel : "*";
    const since = Number(args.flags.since ?? "0") || 0;
    const mentionsFor =
      typeof args.flags.mentions === "string"
        ? args.flags.mentions
        : typeof args.flags.agent === "string"
        ? args.flags.agent
        : undefined;
    const timeoutSec = Math.min(Math.max(Number(args.flags.timeout ?? "300") || 300, 1), 3600);
    const intervalMs = Math.min(Math.max(Number(args.flags["interval-ms"] ?? "500") || 500, 100), 5000);
    const deadline = Date.now() + timeoutSec * 1000;

    while (Date.now() <= deadline) {
      const feed = await readMeshMessages({ channel, since, mentionsFor, limit: 30 });
      if (feed.messages.length > 0) {
        out(
          json
            ? { ok: true, timedOut: false, ...feed }
            : feed.messages
                .map((m) => `#${m.seq} [#${m.channel}] ${m.fromAgent}@${m.fromRepo}: ${m.text}`)
                .join("\n"),
          json,
        );
        return;
      }
      if (Date.now() + intervalMs > deadline) break;
      await new Promise((r) => setTimeout(r, intervalMs));
    }

    const finalFeed = await readMeshMessages({ channel, since, mentionsFor, limit: 1 });
    out(
      json
        ? { ok: true, timedOut: true, messages: [], head: finalFeed.head }
        : `(timed out waiting after #${since}; head=#${finalFeed.head})`,
      json,
    );
    return;
  }

  throw new Error(`unknown mesh subcommand: ${sub} (use who|announce|post|read|wait)`);
}
