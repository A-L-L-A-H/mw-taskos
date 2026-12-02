/**
 * @moonwitness/plan-taskos — User Config Loader (~/.plan-taskos/config.json)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  AutoClosePolicy,
  RawTaskosConfig,
  ResolvedCloudConfig,
  ResolvedTaskosConfig,
  TaskVisibility,
} from "./types.js";

const VALID_POLICIES = new Set<AutoClosePolicy>(["report-only", "auto-close", "never"]);

export function defaultTaskosConfigPath(): string {
  return join(homedir(), ".plan-taskos", "config.json");
}

function normalizeEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid cloud endpoint protocol: ${parsed.protocol}`);
  }
  return trimmed;
}

function resolvePolicy(raw: RawTaskosConfig): AutoClosePolicy {
  const candidate = raw.autoClosePolicy ?? raw.github?.autoClosePolicy ?? "report-only";
  if (VALID_POLICIES.has(candidate)) {
    return candidate;
  }
  return "report-only";
}

function resolveVisibility(value: unknown): TaskVisibility {
  return value === "public" ? "public" : "private";
}

export function loadTaskosConfig(options: {
  readonly configPath?: string;
  readonly env?: NodeJS.ProcessEnv;
} = {}): ResolvedTaskosConfig {
  const configPath = options.configPath ?? defaultTaskosConfigPath();
  const env = options.env ?? process.env;

  let raw: RawTaskosConfig = {};
  const exists = existsSync(configPath);
  if (exists) {
    const content = readFileSync(configPath, "utf8");
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Invalid config JSON object in ${configPath}`);
    }
    raw = parsed as RawTaskosConfig;
  }

  const autoClosePolicy = resolvePolicy(raw);
  const rawCloud = raw.cloud;
  const rawUrl = rawCloud?.url?.trim() || env.TASKOS_CLOUD_URL?.trim();

  let cloud: ResolvedCloudConfig | undefined;
  if (rawUrl) {
    const syncEnvName = rawCloud?.syncTokenEnv?.trim() || "TASKOS_SYNC_TOKEN";
    const readEnvName = rawCloud?.readTokenEnv?.trim() || "TASKOS_READ_TOKEN";
    const syncToken = env[syncEnvName]?.trim() || rawCloud?.syncToken?.trim() || undefined;
    const readToken = env[readEnvName]?.trim() || rawCloud?.readToken?.trim() || undefined;
    const tenantId = rawCloud?.tenantId?.trim() || env.TASKOS_TENANT_ID?.trim() || "default";

    cloud = {
      url: normalizeEndpointUrl(rawUrl),
      tenantId,
      syncToken,
      readToken,
      defaultVisibility: resolveVisibility(rawCloud?.defaultVisibility),
    };
  }

  return {
    configPath,
    exists,
    autoClosePolicy,
    cloud,
  };
}

export function saveTaskosConfig(
  config: RawTaskosConfig,
  configPath = defaultTaskosConfigPath()
): void {
  mkdirSync(dirname(configPath), { recursive: true });
  const payload: RawTaskosConfig = {
    schemaVersion: config.schemaVersion ?? "1.0.0",
    ...config,
  };
  writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}
