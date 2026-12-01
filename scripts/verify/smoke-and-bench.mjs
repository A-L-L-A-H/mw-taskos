#!/usr/bin/env node
/**
 * Standalone non-destructive smoke test & latency benchmark against built `dist/`.
 * Measures bundle size, real HTTP endpoint latency/RPS, OWASP response headers,
 * WebP MIME serving, and SQLite `BEGIN IMMEDIATE` lease transaction performance.
 */

import { mkdtemp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { openBrainStore } from "../../dist/brain/storage.js";
import { initializeBrainSchema } from "../../dist/brain/schema.js";
import { reindexBrainFromRepo } from "../../dist/brain/reindex.js";
import { scaffoldPlanBundle } from "../../dist/cli-commands-exec.js";
import { claimTaskLease } from "../../dist/runner/lease-manager.js";
import { EMBEDDED_UI_ASSETS } from "../../dist/server/generated/embedded-ui.js";
import { startObservatoryServer } from "../../dist/server/observatory-server.js";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const MAX_ENTRY_JS_BYTES = 500 * 1024;

function summarize(samplesMs, totalElapsedMs, errors) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pick = (pct) => {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(3));
  };
  const rps = totalElapsedMs > 0 ? Number(((sorted.length / totalElapsedMs) * 1000).toFixed(1)) : 0;
  return {
    count: sorted.length,
    errors,
    minMs: sorted.length > 0 ? Number(sorted[0].toFixed(3)) : 0,
    p50Ms: pick(50),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: sorted.length > 0 ? Number(sorted[sorted.length - 1].toFixed(3)) : 0,
    rps,
  };
}

async function benchHttpEndpoint(baseUrl, path, count, verifyFn) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`${baseUrl}${path}`);
    await res.arrayBuffer();
  }
  const samples = [];
  let errors = 0;
  const tStart = performance.now();
  for (let i = 0; i < count; i++) {
    const reqStart = performance.now();
    const res = await fetch(`${baseUrl}${path}`);
    await res.arrayBuffer();
    samples.push(performance.now() - reqStart);
    if (!res.ok) errors++;
    if (i === 0 && verifyFn) {
      verifyFn(res);
    }
  }
  const totalElapsedMs = performance.now() - tStart;
  return summarize(samples, totalElapsedMs, errors);
}

function assertSecurityHeaders(res, route, isHtmlOrStatic) {
  const xcto = res.headers.get("x-content-type-options");
  const xfo = res.headers.get("x-frame-options");
  const rp = res.headers.get("referrer-policy");
  if (xcto !== "nosniff") throw new Error(`${route}: expected x-content-type-options=nosniff, got ${xcto}`);
  if (xfo !== "DENY") throw new Error(`${route}: expected x-frame-options=DENY, got ${xfo}`);
  if (rp !== "no-referrer") throw new Error(`${route}: expected referrer-policy=no-referrer, got ${rp}`);
  if (isHtmlOrStatic) {
    const csp = res.headers.get("content-security-policy") ?? "";
    if (!csp.includes("frame-ancestors 'none'") || !csp.includes("base-uri 'self'")) {
      throw new Error(`${route}: CSP missing frame-ancestors 'none' or base-uri 'self': ${csp}`);
    }
  }
}

async function inspectBundleBudget() {
  const embeddedKeys = Object.keys(EMBEDDED_UI_ASSETS);
  const webpKey = embeddedKeys.find((k) => k.endsWith(".webp")) ?? null;
  const webpCount = embeddedKeys.filter((k) => k.endsWith(".webp")).length;

  let entryJsFile = null;
  let entryJsBytes = 0;
  const assetsDir = join(repoRoot, "ui", "dist", "assets");
  try {
    const files = await readdir(assetsDir);
    const indexJs = files.find((f) => f.startsWith("index-") && f.endsWith(".js"));
    if (indexJs) {
      entryJsFile = indexJs;
      entryJsBytes = (await stat(join(assetsDir, indexJs))).size;
    }
  } catch {
    const embeddedEntryKey = embeddedKeys.find((k) => k.includes("/index-") && k.endsWith(".js"));
    if (embeddedEntryKey) {
      entryJsFile = embeddedEntryKey;
      entryJsBytes = Buffer.from(EMBEDDED_UI_ASSETS[embeddedEntryKey].base64, "base64").byteLength;
    }
  }

  if (!entryJsFile || entryJsBytes === 0) {
    throw new Error("Could not locate compiled UI entry bundle (index-*.js)");
  }
  if (entryJsBytes >= MAX_ENTRY_JS_BYTES) {
    throw new Error(`UI entry bundle ${entryJsFile} (${entryJsBytes} B) exceeds 500 kB budget`);
  }

  return {
    entryJsFile,
    entryJsBytes,
    entryJsKb: Number((entryJsBytes / 1024).toFixed(2)),
    embeddedAssetCount: embeddedKeys.length,
    webpAssetCount: webpCount,
    sampleWebpRoute: webpKey,
  };
}

async function main() {
  const bundle = await inspectBundleBudget();
  const tempRoot = await mkdtemp(join(tmpdir(), "taskos-smoke-bench-"));
  let store;
  let handle;

  try {
    await mkdir(join(tempRoot, ".plan", ".brain"), { recursive: true });
    await scaffoldPlanBundle(tempRoot, "bench-plan", "Smoke Benchmark Plan");

    const dbPath = join(tempRoot, ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath });
    initializeBrainSchema(store);
    const indexed = await reindexBrainFromRepo(store, tempRoot);
    if (!indexed.nodeCount) {
      throw new Error("Benchmark setup failed: zero nodes indexed");
    }
    const taskRow = store.get("SELECT urn FROM nodes WHERE kind = 'task' LIMIT 1");
    const taskUrn = taskRow?.urn ?? "urn:mw:work:local/repo:bench-plan:W0/T01";

    handle = await startObservatoryServer({
      repoRoot: tempRoot,
      store,
      port: 0,
      registryPath: join(tempRoot, ".plan", "registry.json"),
    });

    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const httpMetrics = {
      "GET /healthz": await benchHttpEndpoint(baseUrl, "/healthz", 100, (res) => assertSecurityHeaders(res, "/healthz", false)),
      "GET /api/policy": await benchHttpEndpoint(baseUrl, "/api/policy", 100, (res) => assertSecurityHeaders(res, "/api/policy", false)),
      "GET /api/automation/status": await benchHttpEndpoint(baseUrl, "/api/automation/status", 100, (res) => assertSecurityHeaders(res, "/api/automation/status", false)),
      "GET /api/snapshot": await benchHttpEndpoint(baseUrl, "/api/snapshot", 30, (res) => assertSecurityHeaders(res, "/api/snapshot", false)),
      "GET /": await benchHttpEndpoint(baseUrl, "/", 20, (res) => assertSecurityHeaders(res, "/", true)),
    };

    if (bundle.sampleWebpRoute) {
      httpMetrics[`GET ${bundle.sampleWebpRoute}`] = await benchHttpEndpoint(
        baseUrl,
        bundle.sampleWebpRoute,
        20,
        (res) => {
          const ct = res.headers.get("content-type");
          if (ct !== "image/webp") {
            throw new Error(`Expected Content-Type image/webp for ${bundle.sampleWebpRoute}, got ${ct}`);
          }
          assertSecurityHeaders(res, bundle.sampleWebpRoute, true);
        },
      );
    }

    const leaseSamples = [];
    let leaseErrors = 0;
    const leaseStart = performance.now();
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      const res = await claimTaskLease(store, {
        taskUrn,
        agentRuntime: "bench",
        sessionId: "bench-sess",
        ttlSec: 300,
      });
      leaseSamples.push(performance.now() - t0);
      if (!res.ok) leaseErrors++;
    }
    const leaseElapsed = performance.now() - leaseStart;

    const querySamples = [];
    const queryStart = performance.now();
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      store.get("SELECT COUNT(*) AS c FROM nodes");
      querySamples.push(performance.now() - t0);
    }
    const queryElapsed = performance.now() - queryStart;

    const integrity = store.get("PRAGMA integrity_check");
    if (integrity?.integrity_check !== "ok") {
      throw new Error(`SQLite PRAGMA integrity_check failed: ${JSON.stringify(integrity)}`);
    }

    const totalErrors =
      Object.values(httpMetrics).reduce((acc, m) => acc + m.errors, 0) + leaseErrors;
    if (totalErrors > 0) {
      throw new Error(`Benchmark encountered ${totalErrors} error(s)`);
    }

    const report = {
      ok: true,
      nodeVersion: process.version,
      platform: `${process.platform}/${process.arch}`,
      bundle,
      http: httpMetrics,
      sqlite: {
        beginImmediateLeaseRenew: summarize(leaseSamples, leaseElapsed, leaseErrors),
        selectCountNodes: summarize(querySamples, queryElapsed, 0),
        integrityCheck: integrity.integrity_check,
      },
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (handle) await handle.close();
    if (store) store.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("smoke-and-bench failed:", err);
  process.exit(1);
});
