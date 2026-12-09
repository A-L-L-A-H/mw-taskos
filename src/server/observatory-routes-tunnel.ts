import { execFile } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import {
  defaultTunnelConfigPath,
  generateRandomLabel,
  isPortAllowed,
  loadTunnelConfig,
  normalizeLabel,
  saveTunnelConfig,
  type TunnelConfig,
} from "../tunnel/router.js";
import { readJsonBody, sendJson } from "./observatory-http.js";

const execFileAsync = promisify(execFile);

export async function detectListeningDevPorts(cfg: TunnelConfig): Promise<number[]> {
  try {
    const cmd = process.platform === "win32" ? "netstat" : "ss";
    const args = process.platform === "win32" ? ["-ano", "-p", "TCP"] : ["-ltnH"];
    const { stdout } = await execFileAsync(cmd, args, { timeout: 2500 });
    const ports = new Set<number>();
    for (const line of stdout.split(/\r?\n/)) {
      if (process.platform === "win32" && !line.includes("LISTENING")) continue;
      const match = /(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\*):(\d{2,5})\b/.exec(line);
      if (!match?.[1]) continue;
      const port = Number(match[1]);
      if (isPortAllowed(port, cfg)) ports.add(port);
    }
    return [...ports].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function handleTunnelStatus(
  res: ServerResponse,
  tunnelConfigPath = defaultTunnelConfigPath(),
): Promise<void> {
  const cfg = loadTunnelConfig(tunnelConfigPath);
  const listeningPorts = await detectListeningDevPorts(cfg);
  const routes = Object.entries(cfg.routes).map(([label, port]) => ({
    label,
    port,
    url: `https://${label}.${cfg.baseDomain}`,
  }));
  sendJson(res, 200, {
    ok: true,
    baseDomain: cfg.baseDomain,
    suffix: cfg.suffix,
    proxyPort: cfg.proxyPort,
    autoPattern: `https://<port>-${cfg.suffix}.${cfg.baseDomain}`,
    allowedPortRanges: cfg.allowedPortRanges,
    blockedPorts: cfg.blockedPorts,
    routes,
    listeningPorts: listeningPorts.map((port) => ({
      port,
      autoUrl: `https://${port}-${cfg.suffix}.${cfg.baseDomain}`,
    })),
    configPath: tunnelConfigPath,
  });
}

export async function handleTunnelExpose(
  req: IncomingMessage,
  res: ServerResponse,
  tunnelConfigPath = defaultTunnelConfigPath(),
): Promise<void> {
  const body = (await readJsonBody(req)) as { port?: unknown; domain?: unknown };
  const port = Number(body?.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    sendJson(res, 400, { ok: false, error: "INVALID_PORT" });
    return;
  }

  const cfg = loadTunnelConfig(tunnelConfigPath);
  if (cfg.blockedPorts.includes(port)) {
    sendJson(res, 400, { ok: false, error: "PORT_BLOCKED", blockedPorts: cfg.blockedPorts });
    return;
  }

  let label: string;
  try {
    const rawDomain = typeof body?.domain === "string" && body.domain.trim() ? body.domain.trim() : undefined;
    label = rawDomain ? normalizeLabel(rawDomain, cfg.baseDomain) : generateRandomLabel(cfg.suffix);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: "INVALID_DOMAIN", message: (err as Error).message });
    return;
  }

  cfg.routes[label] = port;
  saveTunnelConfig(tunnelConfigPath, cfg);

  const urls = [`https://${label}.${cfg.baseDomain}`];
  const autoLabel = `${port}-${cfg.suffix}`;
  if (isPortAllowed(port, cfg) && autoLabel !== label) {
    urls.push(`https://${autoLabel}.${cfg.baseDomain}`);
  }

  sendJson(res, 200, { ok: true, port, label, url: urls[0], urls });
}

export async function handleTunnelUnexpose(
  req: IncomingMessage,
  res: ServerResponse,
  tunnelConfigPath = defaultTunnelConfigPath(),
): Promise<void> {
  const body = (await readJsonBody(req)) as { target?: unknown };
  const target = typeof body?.target === "string" || typeof body?.target === "number" ? String(body.target).trim() : "";
  if (!target) {
    sendJson(res, 400, { ok: false, error: "TARGET_REQUIRED" });
    return;
  }

  const cfg = loadTunnelConfig(tunnelConfigPath);
  const removed: string[] = [];
  const asPort = Number(target);

  if (Number.isInteger(asPort) && asPort > 0 && /^\d+$/.test(target)) {
    for (const [label, port] of Object.entries(cfg.routes)) {
      if (port === asPort) {
        delete cfg.routes[label];
        removed.push(label);
      }
    }
  } else {
    try {
      const label = normalizeLabel(target, cfg.baseDomain);
      if (label in cfg.routes) {
        delete cfg.routes[label];
        removed.push(label);
      }
    } catch {
      sendJson(res, 400, { ok: false, error: "INVALID_TARGET" });
      return;
    }
  }

  saveTunnelConfig(tunnelConfigPath, cfg);
  sendJson(res, 200, { ok: true, removed });
}
