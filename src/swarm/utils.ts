/**
 * Swarm Engine Utilities - Shared helper functions
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function nowIso(): string {
  return new Date().toISOString();
}

export function extractMentions(text: string): string[] {
  const matches = text.match(/@([a-z0-9_-]+)/gi) ?? [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))];
}

export function ensureSession(
  store: BrainStorageDriver,
  repoRoot: string,
  swarmId = "default",
  planId = "",
  title = "WorkGraph Universal Swarm",
  coordinatorRuntime = "universal"
): import("./types.js").SwarmSessionRow {
  const existing = store.get(
    "SELECT * FROM swarm_sessions WHERE swarm_id = ?;",
    swarmId
  ) as import("./types.js").SwarmSessionRow | undefined;
  if (existing) return existing;
  const ts = nowIso();
  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_sessions (swarm_id, plan_id, title, coordinator_runtime,
         workspace_root, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?);`,
      swarmId,
      planId,
      title,
      coordinatorRuntime,
      resolve(repoRoot),
      ts,
      ts
    );
  });
  return store.get(
    "SELECT * FROM swarm_sessions WHERE swarm_id = ?;",
    swarmId
  ) as import("./types.js").SwarmSessionRow;
}

export function syncSwarmPlanOverviewFile(
  store: BrainStorageDriver,
  repoRoot: string,
  swarmId = "default"
): void {
  const session = store.get(
    "SELECT * FROM swarm_sessions WHERE swarm_id = ?;",
    swarmId
  ) as import("./types.js").SwarmSessionRow | undefined;
  const members = store.all(
    "SELECT * FROM swarm_members WHERE swarm_id = ? AND state != 'killed' ORDER BY name;",
    swarmId
  ) as import("./types.js").SwarmMemberRow[];
  const threads = store.all(
    "SELECT * FROM swarm_threads WHERE swarm_id = ? ORDER BY thread_id;",
    swarmId
  ) as import("./types.js").SwarmThreadRow[];

  const tasksMap: Record<string, string> = {};
  for (const m of members) {
    tasksMap[m.name] = m.task_code
      ? `${m.task_code} (${m.runtime} · ${m.state})`
      : `${m.role} (${m.runtime} · ${m.state})`;
  }

  const overview = {
    goal: {
      title: session?.title ?? "WorkGraph Universal Swarm",
      line: session?.plan_id
        ? `Coordinating plan ${session.plan_id} across ${members.length} runtime(s).`
        : "Universal multi-agent swarm board.",
    },
    tasks: tasksMap,
    threads: threads.map((t) => ({
      id: t.thread_id,
      title: t.title,
      goal: t.goal,
      tasks: JSON.parse(t.members_json) as string[],
    })),
  };

  const swarmDir = join(repoRoot, ".plan", ".swarm");
  mkdirSync(swarmDir, { recursive: true });
  writeFileSync(join(swarmDir, "plan.json"), `${JSON.stringify(overview, null, 2)}\n`, "utf8");
}