/**
 * Shared types and constants for the Observatory auto-start service manager.
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const WINDOWS_TASK_NAME = "MoonWitness-PlanTaskOS-Observatory";
export const WINDOWS_RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const WINDOWS_RUN_VALUE = "MoonWitnessPlanTaskOS";
export const SYSTEMD_UNIT_NAME = "plan-taskos.service";
export const LAUNCHD_LABEL = "org.moonwitness.plan-taskos";
export const LAUNCHD_PLIST_PATH = join(homedir(), "Library", "LaunchAgents", "org.moonwitness.plan-taskos.plist");
export const SYSTEMD_UNIT_PATH = join(homedir(), ".config", "systemd", "user", "plan-taskos.service");

export type ServiceMechanism = "windows-schtasks" | "windows-hkcu-run" | "systemd-user" | "launchd" | "none";

export interface ServiceSpec {
  readonly host: string;
  readonly port: number;
  readonly executable: string;
  readonly prefixArgs: readonly string[];
  readonly repoRoot?: string;
}

export interface ServiceStatus {
  readonly platform: NodeJS.Platform;
  readonly registered: boolean;
  readonly mechanism: ServiceMechanism;
  readonly running: boolean;
  readonly url: string;
  readonly unitPath: string | null;
  readonly pid: number | null;
  readonly detail: string;
}

export interface ServiceActionResult {
  readonly ok: boolean;
  readonly action: string;
  readonly dryRun: boolean;
  readonly mechanism: string;
  readonly unitPath: string | null;
  readonly commands: readonly string[];
  readonly detail: string;
}

export function defaultTaskosHomeDir(): string {
  return join(homedir(), ".plan-taskos");
}

export function isCompiledBinaryImpl(execPath = process.execPath): boolean {
  const { basename } = require("node:path");
  const base = basename(execPath).toLowerCase();
  return base !== "node" && base !== "node.exe" && base !== "bun" && base !== "bun.exe";
}

export function resolveServiceSpecImpl(options?: {
  readonly host?: string;
  readonly port?: number;
  readonly repoRoot?: string;
  readonly cliEntryPath?: string;
  readonly binOverride?: string;
}): ServiceSpec {
  const host = options?.host ?? "127.0.0.1";
  const port = options?.port ?? 4550;
  let executable = "plan-taskos";
  let prefixArgs: readonly string[] = [];

  if (options?.binOverride) {
    executable = options.binOverride;
  } else if (isCompiledBinaryImpl()) {
    executable = process.execPath;
  } else if (options?.cliEntryPath) {
    executable = process.execPath;
    prefixArgs = [resolve(options.cliEntryPath)];
  }

  return { host, port, executable, prefixArgs, repoRoot: options?.repoRoot };
}
