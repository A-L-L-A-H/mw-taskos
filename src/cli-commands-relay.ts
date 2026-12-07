/**
 * CLI Relay Commands
 *
 * Contains: relay serve, relay status.
 * Wires up the Mesh Relay HTTP server.
 */

import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import type { ParsedArgs } from "./cli.js";
import { openBrainStore } from "./brain/storage.js";
import { initializeBrainSchema } from "./brain/schema.js";
import { startRelayServer, type RelayOptions } from "./relay/server.js";

function out(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

function defaultRelayDbPath(): string {
  return join(homedir(), ".plan-taskos", "relay.sqlite");
}

async function loadRelayToken(configPath: string | undefined): Promise<string | undefined> {
  const path = configPath ?? join(homedir(), ".plan-taskos", "taskos.json");
  try {
    const txt = await readFile(path, "utf8");
    const cfg = JSON.parse(txt) as { relayToken?: string; relay?: { token?: string } };
    return cfg.relayToken ?? cfg.relay?.token ?? process.env.TASKOS_RELAY_TOKEN;
  } catch {
    return process.env.TASKOS_RELAY_TOKEN;
  }
}

export async function cmdRelay(repoRoot: string, args: ParsedArgs, json: boolean): Promise<void> {
  const sub = args.positional[0] ?? "serve";

  if (sub === "serve") {
    const port = Number(args.flags.port ?? 4560);
    const host = String(args.flags.host ?? "127.0.0.1");
    const dbPath = String(args.flags.db ?? defaultRelayDbPath());
    const token = String(args.flags.token ?? (await loadRelayToken(args.flags.config as string | undefined)) ?? "");
    const allowRemotePush = args.flags["allow-remote-push"] === true;
    const reapIntervalMs = Math.max(5000, Number(args.flags["reap-interval"] ?? 30000));

    if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost" && !token) {
      out({ error: "TOKEN_REQUIRED", hint: "set TASKOS_RELAY_TOKEN or --token when binding non-loopback" }, json);
      process.exitCode = 1;
      return;
    }

    const options: RelayOptions = {
      port,
      host,
      dbPath,
      token,
      allowRemotePush,
      reapIntervalMs,
    };

    const handle = await startRelayServer(options);
    out(
      json
        ? { ok: true, url: handle.url, token: handle.token }
        : `Mesh Relay listening on ${handle.url}\nToken: ${handle.token}\nAllow remote push: ${handle.allowRemotePush ? "yes" : "no"}\nPress Ctrl+C to stop.`,
      json,
    );

    if (!json) {
      await new Promise<void>((resolve) => {
        process.on("SIGINT", () => resolve());
        process.on("SIGTERM", () => resolve());
      });
    }
    await handle.close();
    out(json ? { ok: true, stopped: true } : "Relay stopped.", json);
    return;
  }

  if (sub === "status") {
    // Quick probe of a running relay
    const url = String(args.flags.url ?? "http://127.0.0.1:4560/healthz");
    try {
      const res = await fetch(url);
      if (res.ok) {
        out(json ? { ok: true, reachable: true } : `Relay reachable at ${url}`, json);
      } else {
        out(json ? { ok: false, reachable: false, status: res.status } : `Relay unreachable: HTTP ${res.status}`, json);
      }
    } catch (e: any) {
      out(json ? { ok: false, reachable: false, error: e.message } : `Relay unreachable: ${e.message}`, json);
    }
    return;
  }

  out({ error: "UNKNOWN_SUBCOMMAND", subcommand: sub, hint: "use 'relay serve' or 'relay status'" }, json);
  process.exitCode = 1;
}
