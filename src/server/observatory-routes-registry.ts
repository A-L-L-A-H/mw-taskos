/**
 * Registry routes: inspect, rescan OS workspaces, and switch the active workspace.
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openBrainStore } from "../brain/storage.js";
import { initializeBrainSchema } from "../brain/schema.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson, type MutableServerState } from "./observatory-http.js";
import { loadOrScanRegistry, scanOsWorkspaces, saveRegistry } from "./workspace-registry.js";

export interface RegistryConfig {
  readonly registryPath?: string;
  readonly roots?: readonly string[];
}

export function loadInitialRegistry(options: {
  readonly registryPath?: string;
  readonly repoRoot: string;
}): ReturnType<typeof loadOrScanRegistry> {
  return loadOrScanRegistry({
    registryPath: options.registryPath,
    roots: options.registryPath ? [options.repoRoot] : undefined,
  });
}

export function handleGetRegistry(res: ServerResponse, state: MutableServerState): void {
  sendJson(res, 200, { activeWorkspace: state.repoRoot, registry: state.registry });
}

export async function handleScanRegistry(
  res: ServerResponse,
  state: MutableServerState,
  registryPath: string | undefined,
  broadcast: () => Promise<void>
): Promise<void> {
  state.registry = scanOsWorkspaces();
  saveRegistry(state.registry, registryPath);
  await broadcast();
  sendJson(res, 200, { ok: true, activeWorkspace: state.repoRoot, registry: state.registry });
}

export async function handleSelectRegistry(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  registryPath: string | undefined,
  broadcast: () => Promise<void>
): Promise<void> {
  const body = await readJsonBody(req);
  const nextPath = typeof body.path === "string" ? resolve(body.path) : "";
  if (!nextPath || !existsSync(nextPath)) {
    sendJson(res, 400, { ok: false, error: "WORKSPACE_NOT_FOUND" });
    return;
  }
  const known = state.registry.entries.some((e) => resolve(e.path) === nextPath);
  if (!known) {
    // The registry may have been scanned from a narrower root; rescan the parent so a
    // sibling workspace can still be selected, then register it.
    const rescanned = scanOsWorkspaces({ roots: [dirname(nextPath)], maxDepth: 1 });
    const found = rescanned.entries.find((e) => resolve(e.path) === nextPath);
    if (!found) {
      sendJson(res, 400, { ok: false, error: "WORKSPACE_NOT_REGISTERED" });
      return;
    }
    state.registry = { ...state.registry, entries: [...state.registry.entries, found] };
    saveRegistry(state.registry, registryPath);
  }
  const nextDbPath = join(nextPath, ".plan", ".brain", "taskos.sqlite");
  const nextStore = await openBrainStore({ dbPath: nextDbPath });
  initializeBrainSchema(nextStore);
  if (state.ownsStore) state.store.close();
  state.store = nextStore;
  state.ownsStore = true;
  state.repoRoot = nextPath;
  await broadcast();
  sendJson(res, 200, { ok: true, activeWorkspace: state.repoRoot });
}
