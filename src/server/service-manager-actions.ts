/**
 * @moonwitness/plan-taskos — Cross-Platform Service Manager Actions
 *
 * Unified entry point delegating to platform-specific implementations.
 */

import { dirname, join, resolve } from "node:path";
import {
  defaultTaskosHomeDir,
  isCompiledBinaryImpl,
} from "./service-manager-types.js";
import { renderSystemdUnit } from "./service-manager-render.js";
import type { ServiceActionResult, ServiceSpec, ServiceStatus } from "./service-manager-types.js";

// Platform-specific implementations
import {
  installWindowsAutostart,
  uninstallWindows,
  readWindowsStatus,
} from "./service-manager-windows.js";
import {
  installLinuxAutostart,
  uninstallLinux,
  readLinuxStatus,
} from "./service-manager-linux.js";
import {
  installDarwinAutostart,
  uninstallDarwin,
  readDarwinStatus,
} from "./service-manager-darwin.js";

// Common utilities
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

export function defaultTaskosHomeDirRe(): string {
  return defaultTaskosHomeDir();
}

function runCmd(command: string, args: readonly string[]): { ok: boolean; output: string } {
  const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return {
    ok: res.status === 0,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim(),
  };
}

function writeTextFile(filePath: string, content: string): void {
  mkdirSync(join(dirname(filePath)), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

export function defaultPidFilePathImpl(): string {
  return join(defaultTaskosHomeDir(), "observatory.pid");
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

export function installAutostartServiceImpl(
  spec: ServiceSpec,
  options?: { readonly dryRun?: boolean; readonly writeSystemdPath?: string }
): ServiceActionResult {
  const dryRun = options?.dryRun === true;
  const systemdPath = resolve(options?.writeSystemdPath ?? join(defaultTaskosHomeDir(), "plan-taskos.service"));
  const unitContent = renderSystemdUnit(spec);
  if (!dryRun && process.platform !== "linux") {
    writeTextFile(systemdPath, unitContent);
  }
  if (process.platform === "win32") return installWindowsAutostart(spec, dryRun, systemdPath);
  if (process.platform === "linux") return installLinuxAutostart(dryRun, unitContent, systemdPath);
  if (process.platform === "darwin") return installDarwinAutostart(spec, dryRun);
  return {
    ok: false,
    action: "install",
    dryRun,
    mechanism: "none",
    unitPath: systemdPath,
    commands: [],
    detail: `Unsupported platform: ${process.platform}`,
  };
}

export function uninstallAutostartServiceImpl(options?: { readonly dryRun?: boolean }): ServiceActionResult {
  const dryRun = options?.dryRun === true;
  if (process.platform === "win32") return uninstallWindows(dryRun);
  if (process.platform === "linux") return uninstallLinux(dryRun);
  return uninstallDarwin(dryRun);
}

export async function probeHealth(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 750);
  try {
    const res = await fetch(`${url}/healthz`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function getServiceStatusImpl(spec: ServiceSpec): Promise<ServiceStatus> {
  const url = `http://${spec.host}:${spec.port}`;
  const running = await probeHealth(url);
  const pid = readPidFileImpl(defaultPidFilePathImpl());
  if (process.platform === "win32") return readWindowsStatus(url, running, pid);
  if (process.platform === "linux") return readLinuxStatus(url, running, pid);
  return readDarwinStatus(url, running, pid);
}

export function readPidFileImpl(pidFilePath = defaultPidFilePathImpl()): number | null {
  if (!existsSync(pidFilePath)) return null;
  try {
    const data = JSON.parse(readFileSync(pidFilePath, "utf8")) as { pid?: number };
    return typeof data.pid === "number" ? data.pid : null;
  } catch {
    return null;
  }
}

export function stopObservatoryDaemonImpl(
  pidFilePath = defaultPidFilePathImpl()
): { stopped: boolean; pid: number | null; detail: string } {
  const pid = readPidFileImpl(pidFilePath);
  if (!pid) return { stopped: false, pid: null, detail: "No Observatory PID file found" };
  try {
    process.kill(pid);
    if (existsSync(pidFilePath)) unlinkSync(pidFilePath);
    return { stopped: true, pid, detail: `Stopped Observatory process PID ${pid}` };
  } catch (err) {
    return { stopped: false, pid, detail: `Failed to stop PID ${pid}: ${(err as Error).message}` };
  }
}

// Re-export platform-specific functions for direct use if needed
export {
  isCompiledBinaryImpl,
  installWindowsAutostart,
  uninstallWindows,
  readWindowsStatus,
  installLinuxAutostart,
  uninstallLinux,
  readLinuxStatus,
  installDarwinAutostart,
  uninstallDarwin,
  readDarwinStatus,
};