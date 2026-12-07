import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer, type ObservatoryServerHandle } from "../src/server/observatory-server.js";

function rawHttpRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          });
        });
      }
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe("Observatory Auth & Security Baseline (W1.04)", () => {
  const tempDirs: string[] = [];
  const handles: ObservatoryServerHandle[] = [];
  const stores: BrainStorageDriver[] = [];

  afterEach(async () => {
    for (const handle of handles.splice(0)) {
      await handle.close();
    }
    for (const store of stores.splice(0)) {
      store.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function bootServer(opts?: { tokenFilePath?: string | null; observatoryToken?: string }) {
    const dir = mkdtempSync(join(tmpdir(), "taskos-obs-auth-"));
    tempDirs.push(dir);
    const store = await openBrainStore({ dbPath: join(dir, "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
    stores.push(store);
    const handle = await startObservatoryServer({
      repoRoot: dir,
      store,
      port: 0,
      host: "127.0.0.1",
      tokenFilePath: opts?.tokenFilePath,
      observatoryToken: opts?.observatoryToken,
      enableCloudScheduler: false,
    });
    handles.push(handle);
    return { dir, handle };
  }

  it("generates a 32-byte hex token per boot, writes token file when configured, and injects meta tag in index.html", async () => {
    const tokenDir = mkdtempSync(join(tmpdir(), "taskos-token-file-"));
    tempDirs.push(tokenDir);
    const tokenFilePath = join(tokenDir, "observatory.token");

    const { handle } = await bootServer({ tokenFilePath });
    expect(handle.observatoryToken).toMatch(/^[a-f0-9]{64}$/);
    expect(existsSync(tokenFilePath)).toBe(true);
    expect(readFileSync(tokenFilePath, "utf8").trim()).toBe(handle.observatoryToken);

    const htmlRes = await fetch(`${handle.url}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain(`<meta name="taskos-token" content="${handle.observatoryToken}">`);
  });

  it("rejects Origin-less mutating requests without X-TaskOS-Token or with wrong token, and allows valid token", async () => {
    const { handle } = await bootServer();

    // Missing token, no Origin header -> 401
    const noTokenRes = await rawHttpRequest({
      port: handle.port,
      method: "POST",
      path: "/api/leases/reap",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(noTokenRes.status).toBe(401);
    expect(JSON.parse(noTokenRes.body)).toEqual({ error: "UNAUTHORIZED" });

    // Wrong token -> 401
    const wrongTokenRes = await rawHttpRequest({
      port: handle.port,
      method: "POST",
      path: "/api/leases/reap",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": "deadbeef",
      },
      body: JSON.stringify({}),
    });
    expect(wrongTokenRes.status).toBe(401);

    // PUT / PATCH / DELETE without token -> 401
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const res = await rawHttpRequest({
        port: handle.port,
        method,
        path: "/api/leases/reap",
      });
      expect(res.status).toBe(401);
    }

    // Valid token -> 200
    const okRes = await rawHttpRequest({
      port: handle.port,
      method: "POST",
      path: "/api/leases/reap",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": handle.observatoryToken,
      },
      body: JSON.stringify({}),
    });
    expect(okRes.status).toBe(200);
  });

  it("blocks Host DNS rebinding and cross-origin mutating requests", async () => {
    const { handle } = await bootServer();

    const dnsRebindRes = await rawHttpRequest({
      port: handle.port,
      method: "GET",
      path: "/healthz",
      headers: { host: "evil.example.com:4550" },
    });
    expect(dnsRebindRes.status).toBe(403);
    expect(JSON.parse(dnsRebindRes.body)).toEqual({ error: "FORBIDDEN_HOST" });

    const crossOriginRes = await rawHttpRequest({
      port: handle.port,
      method: "POST",
      path: "/api/leases/reap",
      headers: {
        origin: "https://evil.example.com",
        "content-type": "application/json",
        "x-taskos-token": handle.observatoryToken,
      },
      body: JSON.stringify({}),
    });
    expect(crossOriginRes.status).toBe(403);
    expect(JSON.parse(crossOriginRes.body)).toEqual({ error: "CROSS_ORIGIN_FORBIDDEN" });
  });

  it("hardens /api/swarm/kill to reject arbitrary command/args/runtime fields", async () => {
    const { handle } = await bootServer();

    const badKillRes = await rawHttpRequest({
      port: handle.port,
      method: "POST",
      path: "/api/swarm/kill",
      headers: {
        "content-type": "application/json",
        "x-taskos-token": handle.observatoryToken,
      },
      body: JSON.stringify({ memberName: "worker-1", command: "calc.exe", args: ["/c", "whoami"] }),
    });
    expect(badKillRes.status).toBe(400);
    const parsed = JSON.parse(badKillRes.body) as { ok: boolean; error: string; fields?: string[] };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe("FORBIDDEN_BODY_FIELDS");
    expect(parsed.fields).toEqual(["command", "args"]);
  });
});
