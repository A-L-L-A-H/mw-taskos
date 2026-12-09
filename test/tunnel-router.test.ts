import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  defaultTunnelConfig,
  generateRandomLabel,
  normalizeLabel,
  resolveHostToPort,
  saveTunnelConfig,
  startTunnelProxy,
  type TunnelProxyHandle,
} from "../src/tunnel/router.js";

describe("tunnel router", () => {
  const handles: TunnelProxyHandle[] = [];
  const servers: http.Server[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    while (servers.length > 0) {
      await new Promise<void>((resolve) => servers.pop()!.close(() => resolve()));
    }
    while (tempDirs.length > 0) {
      await rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("resolves auto <port>-rz hostnames within allowed ranges and rejects blocked or out-of-range ports", () => {
    const cfg = defaultTunnelConfig();

    expect(resolveHostToPort("8000-rz.a-l-l-a-h.com", cfg)).toBe(8000);
    expect(resolveHostToPort("3000-rz.a-l-l-a-h.com:443", cfg)).toBe(3000);
    expect(resolveHostToPort("5173-rz.a-l-l-a-h.com", cfg)).toBe(5173);

    // Blocked internal ports
    expect(resolveHostToPort("3425-rz.a-l-l-a-h.com", cfg)).toBeNull();
    expect(resolveHostToPort("4550-rz.a-l-l-a-h.com", cfg)).toBeNull();
    expect(resolveHostToPort("13425-rz.a-l-l-a-h.com", cfg)).toBeNull();

    // Out-of-range port & multi-level subdomain
    expect(resolveHostToPort("22-rz.a-l-l-a-h.com", cfg)).toBeNull();
    expect(resolveHostToPort("8000.rz.a-l-l-a-h.com", cfg)).toBeNull();
    expect(resolveHostToPort("8000-rz.other.com", cfg)).toBeNull();
  });

  it("supports multiple custom or random aliases for the same port", () => {
    const cfg = defaultTunnelConfig();
    const randomLabel = generateRandomLabel(cfg.suffix);
    expect(randomLabel).toMatch(/^[a-z0-9]{6}-rz$/);

    cfg.routes[randomLabel] = 8080;
    cfg.routes[normalizeLabel("app-demo.a-l-l-a-h.com", cfg.baseDomain)] = 8080;

    expect(resolveHostToPort(`${randomLabel}.a-l-l-a-h.com`, cfg)).toBe(8080);
    expect(resolveHostToPort("app-demo.a-l-l-a-h.com", cfg)).toBe(8080);
    expect(resolveHostToPort("8080-rz.a-l-l-a-h.com", cfg)).toBe(8080);
  });

  it("proxies HTTP requests based on Host header and reloads config updates", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-tunnel-"));
    tempDirs.push(dir);
    const configPath = join(dir, "tunnel-routes.json");

    const target = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`ok:${req.headers["x-forwarded-host"]}:${req.url}`);
    });
    servers.push(target);
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", () => resolve()));
    const targetAddr = target.address();
    const targetPort = typeof targetAddr === "object" && targetAddr ? targetAddr.port : 0;

    const cfg = defaultTunnelConfig();
    cfg.allowedPortRanges = [[targetPort, targetPort]];
    cfg.routes["custom-app"] = targetPort;
    saveTunnelConfig(configPath, cfg);

    const proxy = await startTunnelProxy({ configPath, host: "127.0.0.1", port: 0 });
    handles.push(proxy);

    const requestWithHost = (hostHeader: string, path = "/hello") =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          { hostname: "127.0.0.1", port: proxy.port, path, method: "GET", headers: { host: hostHeader } },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c) => chunks.push(Buffer.from(c)));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          },
        );
        req.on("error", reject);
        req.end();
      });

    const autoRes = await requestWithHost(`${targetPort}-rz.a-l-l-a-h.com`, "/ping");
    expect(autoRes.status).toBe(200);
    expect(autoRes.body).toBe(`ok:${targetPort}-rz.a-l-l-a-h.com:/ping`);

    const customRes = await requestWithHost("custom-app.a-l-l-a-h.com", "/v2");
    expect(customRes.status).toBe(200);
    expect(customRes.body).toBe("ok:custom-app.a-l-l-a-h.com:/v2");

    const missingRes = await requestWithHost("unknown.a-l-l-a-h.com");
    expect(missingRes.status).toBe(404);
  });
});
