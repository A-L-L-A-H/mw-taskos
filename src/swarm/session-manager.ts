/**
 * Swarm Session Management - Session initialization and title updates
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans } from "../core/loader.js";
import { resolve } from "node:path";
import { ensureSession, syncSwarmPlanOverviewFile, nowIso } from "./utils.js";
import type { InitOrTitleSwarmInput, SwarmSessionRow } from "./types.js";

export async function initOrTitleSwarm(
  store: BrainStorageDriver,
  repoRoot: string,
  input: InitOrTitleSwarmInput
): Promise<SwarmSessionRow> {
  const swarmId = input.swarmId ?? "default";
  const ts = nowIso();
  const discovered = input.planId ? null : (await discoverPlans(repoRoot))[0];
  const planId = input.planId ?? discovered?.manifest.plan_id ?? "";
  const coord = input.coordinatorRuntime ?? "universal";

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_sessions (swarm_id, plan_id, title, coordinator_runtime,
         workspace_root, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT(swarm_id) DO UPDATE SET title = excluded.title,
         plan_id = CASE WHEN excluded.plan_id != '' THEN excluded.plan_id ELSE swarm_sessions.plan_id END,
         coordinator_runtime = excluded.coordinator_runtime,
         updated_at = excluded.updated_at;`,
      swarmId,
      planId,
      input.title,
      coord,
      resolve(repoRoot),
      ts,
      ts
    );
  });

  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  return store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow;
}