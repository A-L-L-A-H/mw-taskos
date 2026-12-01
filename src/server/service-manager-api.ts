/**
 * Public function signatures for the service manager, delegating to the
 * implementation modules (service-manager-render / service-manager-actions).
 */

import {
  defaultTaskosHomeDir,
  SYSTEMD_UNIT_NAME,
  type ServiceActionResult,
  type ServiceSpec,
  type ServiceStatus,
} from "./service-manager-types.js";
import { join, resolve } from "node:path";
import {
  defaultPidFilePathImpl,
  getServiceStatusImpl,
  installAutostartServiceImpl,
  isCompiledBinaryImpl,
  readPidFileImpl,
  resolveServiceSpecImpl,
  stopObservatoryDaemonImpl,
  uninstallAutostartServiceImpl,
} from "./service-manager-actions.js";

export function defaultPidFilePath(): string {
  return defaultPidFilePathImpl();
}

export function isCompiledBinary(execPath = process.execPath): boolean {
  return isCompiledBinaryImpl(execPath);
}

export function resolveServiceSpec(options?: {
  readonly host?: string;
  readonly port?: number;
  readonly repoRoot?: string;
  readonly cliEntryPath?: string;
  readonly binOverride?: string;
}): ServiceSpec {
  return resolveServiceSpecImpl(options);
}

export function installAutostartService(
  spec: ServiceSpec,
  options?: { readonly dryRun?: boolean; readonly writeSystemdPath?: string }
): ServiceActionResult {
  return installAutostartServiceImpl(spec, options);
}

export function uninstallAutostartService(options?: { readonly dryRun?: boolean }): ServiceActionResult {
  return uninstallAutostartServiceImpl(options);
}

export function readPidFile(pidFilePath = defaultPidFilePath()): number | null {
  return readPidFileImpl(pidFilePath);
}

export function stopObservatoryDaemon(
  pidFilePath = defaultPidFilePath()
): { stopped: boolean; pid: number | null; detail: string } {
  return stopObservatoryDaemonImpl(pidFilePath);
}

export async function getServiceStatus(spec: ServiceSpec): Promise<ServiceStatus> {
  return getServiceStatusImpl(spec);
}

export function defaultSystemdUnitPath(): string {
  return resolve(join(defaultTaskosHomeDir(), SYSTEMD_UNIT_NAME));
}
