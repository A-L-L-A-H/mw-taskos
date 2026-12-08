import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type PortRange = readonly [number, number];

export interface TunnelConfig {
  baseDomain: string;
  suffix: string;
  proxyPort: number;
  allowedPortRanges: PortRange[];
  blockedPorts: number[];
  routes: Record<string, number>;
}

export interface TunnelProxyHandle {
  url: string;
  port: number;
  configPath: string;
  close(): Promise<void>;
}

const LABEL_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const RANDOM_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function defaultTunnelConfig(): TunnelConfig {
  return {
    baseDomain: "a-l-l-a-h.com",
    suffix: "rz",
    proxyPort: 13425,
    allowedPortRanges: [
      [3000, 3999],
      [5000, 5999],
      [8000, 8999],
    ],
    blockedPorts: [3425, 4550, 13425],
    routes: {},
  };
}

export function defaultTunnelConfigPath(): string {
  return join(homedir(), ".plan-taskos", "tunnel-routes.json");
}

export function loadTunnelConfig(configPath = defaultTunnelConfigPath()): TunnelConfig {
  const defaults = defaultTunnelConfig();
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8")) as Partial<TunnelConfig>;
    return {
      baseDomain: typeof raw.baseDomain === "string" && raw.baseDomain ? raw.baseDomain.toLowerCase() : defaults.baseDomain,
      suffix: typeof raw.suffix === "string" && raw.suffix ? raw.suffix.toLowerCase() : defaults.suffix,
      proxyPort: typeof raw.proxyPort === "number" && raw.proxyPort > 0 ? raw.proxyPort : defaults.proxyPort,
      allowedPortRanges: Array.isArray(raw.allowedPortRanges) ? raw.allowedPortRanges : defaults.allowedPortRanges,
      blockedPorts: Array.isArray(raw.blockedPorts) ? raw.blockedPorts : defaults.blockedPorts,
      routes: raw.routes && typeof raw.routes === "object" ? { ...raw.routes } : {},
    };
  } catch {
    return defaults;
  }
}

export function saveTunnelConfig(configPath: string, cfg: TunnelConfig): void {
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
}

export function generateRandomLabel(suffix: string): string {
  const bytes = randomBytes(6);
  let id = "";
  for (let i = 0; i < 6; i++) {
    id += RANDOM_ALPHABET[bytes[i] % RANDOM_ALPHABET.length];
  }
  return `${id}-${suffix}`;
}

export function normalizeLabel(input: string, baseDomain: string): string {
  let value = input.trim().toLowerCase();
  const domainSuffix = `.${baseDomain.toLowerCase()}`;
  if (value.endsWith(domainSuffix)) {
    value = value.slice(0, -domainSuffix.length);
  }
  if (!LABEL_REGEX.test(value)) {
    throw new Error(`Invalid subdomain label "${input}". Use single-level [a-z0-9-] (max 63 chars).`);
  }
  return value;
}

export function isPortAllowed(port: number, cfg: TunnelConfig): boolean {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  if (cfg.blockedPorts.includes(port)) return false;
  return cfg.allowedPortRanges.some(([min, max]) => port >= min && port <= max);
}

export function resolveHostToPort(hostHeader: string | undefined, cfg: TunnelConfig): number | null {
  if (!hostHeader) return null;
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, "");
  const domainSuffix = `.${cfg.baseDomain.toLowerCase()}`;
  if (!host.endsWith(domainSuffix)) return null;

  const label = host.slice(0, -domainSuffix.length);
  if (!label || label.includes(".")) return null;

  const explicitPort = cfg.routes[label];
  if (typeof explicitPort === "number" && Number.isInteger(explicitPort) && explicitPort >= 1 && explicitPort <= 65535) {
    if (cfg.blockedPorts.includes(explicitPort)) return null;
    return explicitPort;
  }

  const escapedSuffix = cfg.suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const autoMatch = new RegExp(`^(\\d{2,5})-${escapedSuffix}$`).exec(label);
  if (!autoMatch) return null;

  const port = Number(autoMatch[1]);
  return isPortAllowed(port, cfg) ? port : null;
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export async function startTunnelProxy(options?: {
  configPath?: string;
  host?: string;
  port?: number;
}): Promise<TunnelProxyHandle> {
  const configPath = options?.configPath ?? defaultTunnelConfigPath();
  let cachedConfig = loadTunnelConfig(configPath);
  let cachedMtime = 0;
  try {
    cachedMtime = statSync(configPath).mtimeMs;
  } catch {
    cachedMtime = 0;
  }

  const getConfig = (): TunnelConfig => {
    try {
      const mtime = statSync(configPath).mtimeMs;
      if (mtime !== cachedMtime) {
        cachedConfig = loadTunnelConfig(configPath);
        cachedMtime = mtime;
      }
    } catch {
      // keep last valid/default config if file does not exist
    }
    return cachedConfig;
  };

  const host = options?.host ?? "127.0.0.1";
  const listenPort = options?.port ?? cachedConfig.proxyPort;

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const cfg = getConfig();
    const targetPort = resolveHostToPort(req.headers.host, cfg);
    if (targetPort === null) {
      sendJson(res, 404, {
        error: "TUNNEL_ROUTE_NOT_FOUND",
        host: req.headers.host ?? null,
      });
      return;
    }

    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: targetPort,
        path: req.url ?? "/",
        method: req.method ?? "GET",
        headers: {
          ...req.headers,
          "x-forwarded-host": req.headers.host ?? "",
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        sendJson(res, 502, {
          error: "TUNNEL_UPSTREAM_UNREACHABLE",
          port: targetPort,
          message: err.message,
        });
      } else {
        res.destroy(err);
      }
    });

    req.pipe(proxyReq);
  });

  server.on("upgrade", (req, clientSocket, head) => {
    const cfg = getConfig();
    const targetPort = resolveHostToPort(req.headers.host, cfg);
    if (targetPort === null) {
      clientSocket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const upstream = net.connect(targetPort, "127.0.0.1", () => {
      const headerLines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        headerLines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1] ?? ""}`);
      }
      upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });

    upstream.on("error", () => {
      clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
    });
    clientSocket.on("error", () => upstream.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, host, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const boundPort = typeof addr === "object" && addr ? addr.port : listenPort;

  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    configPath,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
