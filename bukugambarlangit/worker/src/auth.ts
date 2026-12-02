import type { WorkerEnv } from "./types.js";

export type AccessTier = "public" | "read" | "sync";

export type AuthCheckResult =
  | { readonly ok: true; readonly grantedTier: AccessTier }
  | { readonly ok: false; readonly status: 401 | 403 | 503; readonly error: string };

/** Constant-time string comparison to avoid timing side-channels on bearer tokens. */
export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export function extractBearerToken(request: Request): string | null {
  const raw = request.headers.get("authorization") ?? request.headers.get("Authorization");
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!match) return null;
  const token = match[1]?.trim() ?? "";
  return token.length > 0 ? token : null;
}

export function resolveTenantId(env: WorkerEnv): string {
  const configured = env.TENANT_ID?.trim();
  return configured && configured.length > 0 ? configured : "default";
}

export function authorizeTier(request: Request, env: WorkerEnv, required: AccessTier): AuthCheckResult {
  if (required === "public") {
    return { ok: true, grantedTier: "public" };
  }

  const presented = extractBearerToken(request);
  if (!presented) {
    return { ok: false, status: 401, error: "missing_or_invalid_bearer_token" };
  }

  const syncToken = env.SYNC_TOKEN?.trim() || "";
  const readToken = env.READ_TOKEN?.trim() || "";

  if (required === "sync") {
    if (!syncToken) {
      return { ok: false, status: 503, error: "sync_token_not_configured" };
    }
    if (constantTimeEqual(presented, syncToken)) {
      return { ok: true, grantedTier: "sync" };
    }
    if (readToken && constantTimeEqual(presented, readToken)) {
      return { ok: false, status: 403, error: "insufficient_scope_requires_sync_token" };
    }
    return { ok: false, status: 401, error: "invalid_token" };
  }

  // required === "read" accepts READ_TOKEN or SYNC_TOKEN.
  if (!readToken && !syncToken) {
    return { ok: false, status: 503, error: "read_tokens_not_configured" };
  }
  if (syncToken && constantTimeEqual(presented, syncToken)) {
    return { ok: true, grantedTier: "sync" };
  }
  if (readToken && constantTimeEqual(presented, readToken)) {
    return { ok: true, grantedTier: "read" };
  }
  return { ok: false, status: 401, error: "invalid_token" };
}
