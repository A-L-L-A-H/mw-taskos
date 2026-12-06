/**
 * Layer 2 Zero-Cron Push Wakeup Dispatcher (`mesh_push_targets`).
 *
 * Delivers non-blocking HTTP callbacks to registered loopback webhooks or
 * Antigravity Language Server `ConversationService/CreateConversation` endpoints
 * when `@mention` messages arrive or async Magpie jobs finish.
 */

import crypto from "node:crypto";
import { defaultMeshDbPath, withMeshStore } from "./mesh-store.js";

export type MeshPushTargetKind = "webhook" | "antigravity-conversation";
export type MeshPushEventKind =
  | "mention"
  | "job_done"
  | "job_error"
  | "stall"
  | "agent_crashed"
  | "task_blocked"
  | "escalation";

export const VALID_MESH_PUSH_EVENT_KINDS: ReadonlySet<MeshPushEventKind> = new Set([
  "mention",
  "job_done",
  "job_error",
  "stall",
  "agent_crashed",
  "task_blocked",
  "escalation",
]);

export interface MeshPushTarget {
  readonly targetId: string;
  readonly agent: string;
  readonly kind: MeshPushTargetKind;
  readonly endpoint: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly events: readonly MeshPushEventKind[];
  readonly createdAt: string;
}

export interface RegisterMeshPushTargetInput {
  readonly targetId?: string;
  readonly agent: string;
  readonly kind: MeshPushTargetKind;
  readonly endpoint: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly events?: readonly MeshPushEventKind[];
  readonly allowRemote?: boolean;
  readonly nowIso?: string;
}

export interface MeshPushEvent {
  readonly kind: MeshPushEventKind;
  readonly targets?: readonly string[];
  readonly payload: Record<string, unknown>;
}

export interface MeshPushDispatchSummary {
  readonly attempted: number;
  readonly delivered: number;
  readonly failed: number;
}

interface RawPushTargetRow {
  readonly target_id: string;
  readonly agent: string;
  readonly kind: string;
  readonly endpoint: string;
  readonly headers_json: string;
  readonly events_json: string;
  readonly created_at: string;
}

const DEFAULT_EVENTS: readonly MeshPushEventKind[] = ["mention", "job_done"];
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function safeParseHeaders(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function safeParseEvents(raw: string): MeshPushEventKind[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_EVENTS];
    const valid = parsed.filter(
      (e): e is MeshPushEventKind => typeof e === "string" && VALID_MESH_PUSH_EVENT_KINDS.has(e as MeshPushEventKind),
    );
    return valid.length > 0 ? valid : [...DEFAULT_EVENTS];
  } catch {
    return [...DEFAULT_EVENTS];
  }
}

function mapPushRow(row: RawPushTargetRow): MeshPushTarget {
  const kind: MeshPushTargetKind =
    row.kind === "antigravity-conversation" ? "antigravity-conversation" : "webhook";
  return {
    targetId: row.target_id,
    agent: row.agent,
    kind,
    endpoint: row.endpoint,
    headers: safeParseHeaders(row.headers_json),
    events: safeParseEvents(row.events_json),
    createdAt: row.created_at,
  };
}

export async function registerMeshPushTarget(
  input: RegisterMeshPushTargetInput,
  meshDbPath = defaultMeshDbPath(),
): Promise<MeshPushTarget> {
  const agent = input.agent.trim();
  if (!agent) throw new Error("PUSH_TARGET_AGENT_REQUIRED");
  const endpoint = input.endpoint.trim();
  if (!endpoint) throw new Error("PUSH_TARGET_ENDPOINT_REQUIRED");
  if (input.allowRemote !== true && !isLoopbackEndpoint(endpoint)) {
    throw new Error("PUSH_TARGET_NON_LOOPBACK");
  }

  const targetId =
    (input.targetId?.trim() && input.targetId.trim().length > 0 ? input.targetId.trim() : `push-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`);
  const kind: MeshPushTargetKind =
    input.kind === "antigravity-conversation" ? "antigravity-conversation" : "webhook";
  const headers = input.headers ?? {};
  const events: readonly MeshPushEventKind[] =
    input.events && input.events.length > 0 ? input.events : DEFAULT_EVENTS;
  const createdAt = input.nowIso ?? new Date().toISOString();

  await withMeshStore((store) => {
    store.run(
      `INSERT INTO mesh_push_targets (
         target_id, agent, kind, endpoint, headers_json, events_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(target_id) DO UPDATE SET
         agent = excluded.agent,
         kind = excluded.kind,
         endpoint = excluded.endpoint,
         headers_json = excluded.headers_json,
         events_json = excluded.events_json;`,
      targetId,
      agent,
      kind,
      endpoint,
      JSON.stringify(headers),
      JSON.stringify(events),
      createdAt,
    );
  }, meshDbPath);

  return { targetId, agent, kind, endpoint, headers, events, createdAt };
}

export async function unregisterMeshPushTarget(
  targetId: string,
  meshDbPath = defaultMeshDbPath(),
): Promise<{ readonly ok: boolean; readonly targetId: string; readonly removed: boolean }> {
  const cleanId = targetId.trim();
  if (!cleanId) return { ok: false, targetId: "", removed: false };
  const changes = await withMeshStore((store) => {
    const res = store.run(`DELETE FROM mesh_push_targets WHERE target_id = ?;`, cleanId);
    return Number(res.changes ?? 0);
  }, meshDbPath);
  return { ok: true, targetId: cleanId, removed: changes > 0 };
}

export async function listMeshPushTargets(
  options: { readonly agent?: string; readonly meshDbPath?: string } = {},
): Promise<MeshPushTarget[]> {
  const agentNeedle = options.agent?.trim().toLowerCase();
  return withMeshStore((store) => {
    const rows = store.all<RawPushTargetRow>(
      `SELECT * FROM mesh_push_targets ORDER BY created_at DESC LIMIT 200;`,
    );
    const mapped = rows.map(mapPushRow);
    return agentNeedle
      ? mapped.filter((t) => t.agent.toLowerCase() === agentNeedle || t.agent === "*")
      : mapped;
  }, options.meshDbPath);
}

function buildDeliveryRequest(
  target: MeshPushTarget,
  event: MeshPushEvent,
): { readonly url: string; readonly body: string } {
  if (target.kind === "antigravity-conversation") {
    const base = target.endpoint.replace(/\/+$/, "");
    const url = base.endsWith("CreateConversation")
      ? base
      : `${base}/product.v1.ConversationService/CreateConversation`;
    const promptSummary = `[Plan-TaskOS Mesh Wakeup: ${event.kind}] ${JSON.stringify(event.payload)}`;
    return {
      url,
      body: JSON.stringify({ prompt: promptSummary, metadata: event.payload }),
    };
  }
  return {
    url: target.endpoint,
    body: JSON.stringify({ event: event.kind, targets: event.targets ?? [], payload: event.payload }),
  };
}

export async function dispatchMeshPush(
  event: MeshPushEvent,
  options: {
    readonly meshDbPath?: string;
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;
    readonly allowRemote?: boolean;
  } = {},
): Promise<MeshPushDispatchSummary> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(250, Math.min(Number(options.timeoutMs ?? 4000), 15000));

  let candidates: MeshPushTarget[] = [];
  try {
    candidates = await listMeshPushTargets({ meshDbPath: options.meshDbPath });
  } catch {
    return { attempted: 0, delivered: 0, failed: 0 };
  }

  const targetNeedles = new Set((event.targets ?? []).map((t) => t.trim().replace(/^@/, "").toLowerCase()));
  const matched = candidates.filter((target) => {
    if (!target.events.includes(event.kind)) return false;
    if (options.allowRemote !== true && !isLoopbackEndpoint(target.endpoint)) return false;
    if (target.agent === "*" || targetNeedles.size === 0) return true;
    if (targetNeedles.has("all")) return true;
    return targetNeedles.has(target.agent.toLowerCase());
  });

  if (matched.length === 0) return { attempted: 0, delivered: 0, failed: 0 };

  let delivered = 0;
  let failed = 0;

  await Promise.all(
    matched.map(async (target) => {
      const { url, body } = buildDeliveryRequest(target, event);
      try {
        const res = await fetchFn(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...target.headers },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) {
          delivered += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }),
  );

  return { attempted: matched.length, delivered, failed };
}
