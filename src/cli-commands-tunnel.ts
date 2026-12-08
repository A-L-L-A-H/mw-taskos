import type { ParsedArgs } from "./cli.js";
import {
  defaultTunnelConfigPath,
  generateRandomLabel,
  isPortAllowed,
  loadTunnelConfig,
  normalizeLabel,
  saveTunnelConfig,
  startTunnelProxy,
} from "./tunnel/router.js";

function out(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

export async function cmdTunnel(_repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const sub = args.positional[0] ?? "list";
  const configPath = typeof args.flags.config === "string" ? args.flags.config : defaultTunnelConfigPath();

  if (sub === "serve") {
    const cfg = loadTunnelConfig(configPath);
    const port = args.flags.port ? Number(args.flags.port) : cfg.proxyPort;
    const host = typeof args.flags.host === "string" ? args.flags.host : "127.0.0.1";
    const handle = await startTunnelProxy({ configPath, host, port });

    out(
      json
        ? { ok: true, url: handle.url, port: handle.port, configPath: handle.configPath, baseDomain: cfg.baseDomain }
        : `TaskOS Tunnel Proxy listening on ${handle.url} (base: *.${cfg.baseDomain}, config: ${handle.configPath})`,
      json,
    );

    if (!json) {
      await new Promise<void>((resolve) => {
        process.once("SIGINT", () => void handle.close().finally(resolve));
        process.once("SIGTERM", () => void handle.close().finally(resolve));
      });
    }
    return;
  }

  if (sub === "expose") {
    const rawPort = args.positional[1];
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      out({ error: "INVALID_PORT", port: rawPort ?? null }, json);
      process.exitCode = 1;
      return;
    }

    const cfg = loadTunnelConfig(configPath);
    if (cfg.blockedPorts.includes(port)) {
      out({ error: "PORT_BLOCKED", port, blockedPorts: cfg.blockedPorts }, json);
      process.exitCode = 1;
      return;
    }

    const rawDomain = typeof args.flags.domain === "string" ? args.flags.domain : undefined;
    const label = rawDomain ? normalizeLabel(rawDomain, cfg.baseDomain) : generateRandomLabel(cfg.suffix);
    cfg.routes[label] = port;
    saveTunnelConfig(configPath, cfg);

    const urls = [`https://${label}.${cfg.baseDomain}`];
    const autoLabel = `${port}-${cfg.suffix}`;
    if (isPortAllowed(port, cfg) && autoLabel !== label) {
      urls.push(`https://${autoLabel}.${cfg.baseDomain}`);
    }

    out(
      json
        ? { ok: true, port, label, url: urls[0], urls, configPath }
        : `Exposed port ${port} -> ${urls.join(" , ")}`,
      json,
    );
    return;
  }

  if (sub === "unexpose") {
    const target = args.positional[1];
    if (!target) {
      out({ error: "TARGET_REQUIRED", hint: "usage: plan-taskos tunnel unexpose <label-or-port>" }, json);
      process.exitCode = 1;
      return;
    }

    const cfg = loadTunnelConfig(configPath);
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
      const label = normalizeLabel(target, cfg.baseDomain);
      if (label in cfg.routes) {
        delete cfg.routes[label];
        removed.push(label);
      }
    }

    saveTunnelConfig(configPath, cfg);
    out(
      json
        ? { ok: true, removed, configPath }
        : removed.length > 0
          ? `Removed routes: ${removed.map((l) => `${l}.${cfg.baseDomain}`).join(", ")}`
          : `No custom routes matched "${target}".`,
      json,
    );
    return;
  }

  if (sub === "list") {
    const cfg = loadTunnelConfig(configPath);
    const customRoutes = Object.entries(cfg.routes).map(([label, port]) => ({
      label,
      url: `https://${label}.${cfg.baseDomain}`,
      port,
    }));
    const payload = {
      baseDomain: cfg.baseDomain,
      autoPattern: `https://<port>-${cfg.suffix}.${cfg.baseDomain}`,
      proxyPort: cfg.proxyPort,
      allowedPortRanges: cfg.allowedPortRanges,
      blockedPorts: cfg.blockedPorts,
      routes: customRoutes,
      configPath,
    };
    if (json) {
      out(payload, true);
    } else {
      const lines = [
        `Auto wildcard: https://<port>-${cfg.suffix}.${cfg.baseDomain} (ranges: ${cfg.allowedPortRanges.map(([a, b]) => `${a}-${b}`).join(", ")}; blocked: ${cfg.blockedPorts.join(", ")})`,
        `Proxy listen: 127.0.0.1:${cfg.proxyPort}`,
        `Custom/random routes (${customRoutes.length}):`,
        ...customRoutes.map((r) => `  - ${r.url} -> 127.0.0.1:${r.port}`),
      ];
      out(lines.join("\n"), false);
    }
    return;
  }

  out({ error: "UNKNOWN_SUBCOMMAND", subcommand: sub, available: ["serve", "expose", "unexpose", "list"] }, json);
  process.exitCode = 1;
}
