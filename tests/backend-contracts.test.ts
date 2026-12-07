import { request as httpRequest } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { loadWorkspacePolicy } from "../src/core/policy.js";
import { APP_VERSION } from "../src/core/version.js";
import { claimTaskLease, listActiveLeases } from "../src/runner/lease-manager.js";
import { startObservatoryServer, type ObservatoryServerHandle } from "../src/server/observatory-server.js";
import { runWatchdogTick } from "../src/server/watchdog.js";

function sendRawHttp(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  rawText: string;
  json: Record<string, unknown>;
}> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const rawText = Buffer.concat(chunks).toString("utf8");
          const contentType = String(res.headers["content-type"] ?? "");
          const json = contentType.includes("application/json")
            ? (JSON.parse(rawText) as Record<string, unknown>)
            : {};
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            rawText,
            json,
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe("backend contracts: policy, security guards, validation, concurrency & watchdog", () => {
  let root: string;
  let store: BrainStorageDriver;
  let handle: ObservatoryServerHandle;
  let port: number;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-contracts-"));
    await mkdir(join(root, ".plan", ".brain"), { recursive: true });
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite") });
    initializeBrainSchema(store);
    handle = await startObservatoryServer({
      repoRoot: root,
      store,
      port: 0,
      registryPath: join(root, ".plan", "registry.json"),
    });
    port = handle.port;
  });

  afterEach(async () => {
    await handle.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });

  it("loads centralized .plan/policy.json overrides and clamps out-of-range fields cleanly", async () => {
    await writeFile(
      join(root, ".plan", "policy.json"),
      JSON.stringify({ leaseTtlSec: 10, maxParallel: 99, autoSleepMinEpisodes: 12, strictPreflight: true }),
      "utf8",
    );
    const resolved = loadWorkspacePolicy(root, { userHomeDir: join(root, "no-user-home") });
    expect(resolved.policy.leaseTtlSec).toBe(60);
    expect(resolved.policy.maxParallel).toBe(24);
    expect(resolved.policy.autoSleepMinEpisodes).toBe(12);
    expect(resolved.policy.strictPreflight).toBe(true);
    expect(resolved.warnings.length).toBe(2);
    expect(resolved.sources.length).toBe(1);
  });

  it("handles malformed JSON in .plan/policy.json without crashing", async () => {
    await writeFile(join(root, ".plan", "policy.json"), "{not-valid-json", "utf8");
    const resolved = loadWorkspacePolicy(root, { userHomeDir: join(root, "no-user-home") });
    expect(resolved.policy.leaseTtlSec).toBe(900);
    expect(resolved.warnings.length).toBe(1);
  });

  it("exposes /healthz v1.0.0, capabilities, /api/policy, and /api/automation/*", async () => {
    const health = await sendRawHttp({ port, method: "GET", path: "/healthz" });
    expect(health.status).toBe(200);
    expect(health.json.version).toBe(APP_VERSION);

    const caps = await sendRawHttp({ port, method: "GET", path: "/.well-known/mw-capabilities" });
    expect(caps.status).toBe(200);
    expect(caps.json.endpoints).toContain("/api/policy");
    expect(caps.json.endpoints).toContain("/api/automation/status");

    const policy = await sendRawHttp({ port, method: "GET", path: "/api/policy" });
    expect(policy.status).toBe(200);
    expect((policy.json.policy as { maxParallel: number }).maxParallel).toBe(3);

    const status = await sendRawHttp({ port, method: "GET", path: "/api/automation/status" });
    expect(status.status).toBe(200);
    expect((status.json.watchdog as { running: boolean }).running).toBe(true);

    const run = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/automation/run",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: "{}",
    });
    expect(run.status).toBe(200);
    expect((run.json.tick as { ok: boolean }).ok).toBe(true);
  });

  it("enforces loopback Host, same-origin POST, content-type, HTTP method & path safety", async () => {
    const badHost = await sendRawHttp({
      port,
      method: "GET",
      path: "/healthz",
      headers: { host: "evil.example:4550" },
    });
    expect(badHost.status).toBe(403);
    expect(badHost.json.error).toBe("FORBIDDEN_HOST");

    const crossOrigin = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/automation/run",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: "{}",
    });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.json.error).toBe("CROSS_ORIGIN_FORBIDDEN");

    const badMedia = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/swarm/post",
      headers: { "content-type": "text/plain", "x-taskos-token": handle.observatoryToken },
      body: "hello",
    });
    expect(badMedia.status).toBe(415);
    expect(badMedia.json.error).toBe("UNSUPPORTED_MEDIA_TYPE");

    const badMethod = await sendRawHttp({
      port,
      method: "DELETE",
      path: "/api/snapshot",
      headers: { "x-taskos-token": handle.observatoryToken },
    });
    expect(badMethod.status).toBe(405);
    expect(badMethod.json.error).toBe("METHOD_NOT_ALLOWED");

    const traversal = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/plans/..%2Fsecret/reindex",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: "{}",
    });
    expect(traversal.status).toBe(400);
    expect(traversal.json.error).toBe("INVALID_PLAN_ID");
  });

  it("rejects invalid API input payloads deterministically", async () => {
    const badAnalyze = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/ai/analyze",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ mode: "hack-the-planet" }),
    });
    expect(badAnalyze.status).toBe(400);
    expect(badAnalyze.json.error).toBe("INVALID_ANALYSIS_MODE");

    const badHeartbeat = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/heartbeat",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ agentRuntime: "codex", sessionId: "s1", status: "sleeping_forever" }),
    });
    expect(badHeartbeat.status).toBe(400);
    expect(badHeartbeat.json.error).toBe("INVALID_HEARTBEAT_STATUS");

    const missingSwarmName = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/swarm/add",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ taskCode: "T01" }),
    });
    expect(missingSwarmName.status).toBe(400);
    expect(missingSwarmName.json.error).toBe("NAME_REQUIRED");

    const missingSwarmText = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/swarm/post",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ agent: "owner" }),
    });
    expect(missingSwarmText.status).toBe(400);
    expect(missingSwarmText.json.error).toBe("TEXT_REQUIRED");

    const missingReconcilePlan = await sendRawHttp({
      port,
      method: "GET",
      path: "/api/reconciliation",
    });
    expect(missingReconcilePlan.status).toBe(400);
  });

  it("prevents concurrent lease stealing, renews same session, and reaps expired leases idempotently", async () => {
    const urn = "urn:mw:work:org/repo:p1:W0/T01";
    const first = await claimTaskLease(store, {
      taskUrn: urn,
      agentRuntime: "codex",
      sessionId: "sess-a",
      ttlSec: 300,
      nowIso: "2026-12-02T00:00:00.000Z",
    });
    expect(first.ok).toBe(true);

    const conflict = await claimTaskLease(store, {
      taskUrn: urn,
      agentRuntime: "claude",
      sessionId: "sess-b",
      ttlSec: 300,
      nowIso: "2026-12-02T00:01:00.000Z",
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe("LEASE_CONFLICT");

    const renew = await claimTaskLease(store, {
      taskUrn: urn,
      agentRuntime: "codex",
      sessionId: "sess-a",
      ttlSec: 600,
      nowIso: "2026-12-02T00:02:00.000Z",
    });
    expect(renew.ok).toBe(true);

    const freshUrn = "urn:mw:work:org/repo:p1:W0/T02";
    await claimTaskLease(store, {
      taskUrn: freshUrn,
      agentRuntime: "gemini",
      sessionId: "sess-c",
      ttlSec: 3600,
      nowIso: "2026-12-02T00:02:00.000Z",
    });

    const { policy } = loadWorkspacePolicy(root);
    const tick1 = await runWatchdogTick(store, root, policy, "2026-12-02T00:20:00.000Z");
    expect(tick1.ok).toBe(true);
    expect(tick1.reapedLeases).toBe(1);

    const tick2 = await runWatchdogTick(store, root, policy, "2026-12-02T00:20:01.000Z");
    expect(tick2.ok).toBe(true);
    expect(tick2.reapedLeases).toBe(0);

    const remaining = await listActiveLeases(store, "2026-12-02T00:20:01.000Z");
    expect(remaining.some((l) => l.taskUrn === freshUrn)).toBe(true);
  });

  it("scaffolds and indexes a real plan via POST /api/plans/init and rejects invalid/duplicate requests", async () => {
    const badId = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/plans/init",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ planId: "../evil", title: "Bad" }),
    });
    expect(badId.status).toBe(400);
    expect(badId.json.error).toBe("INVALID_PLAN_ID");

    const noTitle = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/plans/init",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ planId: "valid-plan", title: "   " }),
    });
    expect(noTitle.status).toBe(400);
    expect(noTitle.json.error).toBe("TITLE_REQUIRED");

    const created = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/plans/init",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ planId: "buku-e2e", title: "Gambar E2E" }),
    });
    expect(created.status).toBe(201);
    expect(created.json.ok).toBe(true);
    expect(created.json.planId).toBe("buku-e2e");

    const snap = await sendRawHttp({ port, method: "GET", path: "/api/snapshot" });
    expect(snap.status).toBe(200);
    const plans = snap.json.plans as Array<{ planId: string }>;
    expect(plans.some((p) => p.planId === "buku-e2e")).toBe(true);

    const dup = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/plans/init",
      headers: { "content-type": "application/json", "x-taskos-token": handle.observatoryToken },
      body: JSON.stringify({ planId: "buku-e2e", title: "Dup" }),
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("PLAN_ALREADY_EXISTS");
  });

  it("sets OWASP security headers on both static UI and JSON API responses", async () => {
    const uiRes = await sendRawHttp({ port, method: "GET", path: "/" });
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(uiRes.headers["x-frame-options"]).toBe("DENY");
    expect(uiRes.headers["referrer-policy"]).toBe("no-referrer");
    expect(String(uiRes.headers["content-security-policy"] ?? "")).toContain("frame-ancestors 'none'");
    expect(String(uiRes.headers["content-security-policy"] ?? "")).toContain("base-uri 'self'");

    const apiRes = await sendRawHttp({ port, method: "GET", path: "/healthz" });
    expect(apiRes.status).toBe(200);
    expect(apiRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(apiRes.headers["x-frame-options"]).toBe("DENY");
    expect(apiRes.headers["referrer-policy"]).toBe("no-referrer");
    expect(apiRes.headers["cache-control"]).toBe("no-store");
  });
});
