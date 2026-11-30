/**
 * @moonwitness/plan-taskos — Linux Service Manager Actions
 *
 * Linux-specific (systemd user unit) install/uninstall/status for the Observatory service.
 */

import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import {
  SYSTEMD_UNIT_NAME,
  defaultTaskosHomeDir,
} from "./service-manager-types.js";
import { renderSystemdUnit } from "./service-manager-render.js";
import type { ServiceActionResult, ServiceSpec, ServiceStatus } from "./service-manager-types.js";

function runCmd(command: string, args: readonly string[]): { ok: boolean; output: string } {
  const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true });
  return {
    ok: res.status === 0,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim(),
  };
}

function writeTextFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

const systemdUserUnitDir = join(homedir(), ".config", "systemd", "user");
const systemdUserUnitPath = join(systemdUserUnitDir, SYSTEMD_UNIT_NAME);

export function installLinuxAutostart(dryRun: boolean, unitContent: string, systemdPath: string): ServiceActionResult {
  const commands = [
    `mkdir -p ${systemdUserUnitDir}`,
    "systemctl --user daemon-reload",
    `systemctl --user enable --now ${SYSTEMD_UNIT_NAME}`,
  ];
  if (dryRun) {
    return {
      ok: true,
      action: "install",
      dryRun: true,
      mechanism: "systemd-user",
      unitPath: systemdUserUnitPath,
      commands,
      detail: `dry-run: ${systemdUserUnitPath}`,
    };
  }
  writeTextFile(systemdUserUnitPath, unitContent);
  if (systemdPath !== systemdUserUnitPath) writeTextFile(systemdPath, unitContent);
  const reload = runCmd("systemctl", ["--user", "daemon-reload"]);
  const enable = reload.ok
    ? runCmd("systemctl", ["--user", "enable", "--now", SYSTEMD_UNIT_NAME])
    : reload;
  const detail = enable.ok
    ? `systemd user unit enabled (${systemdUserUnitPath})`
    : `unit written to ${systemdUserUnitPath}; ` +
      `run: systemctl --user daemon-reload && systemctl --user enable --now ${SYSTEMD_UNIT_NAME}`;
  return {
    ok: true,
    action: "install",
    dryRun: false,
    mechanism: "systemd-user",
    unitPath: systemdUserUnitPath,
    commands,
    detail,
  };
}

export function uninstallLinux(dryRun: boolean): ServiceActionResult {
  const commands = [`systemctl --user disable --now ${SYSTEMD_UNIT_NAME}`, "systemctl --user daemon-reload"];
  if (!dryRun) {
    runCmd("systemctl", ["--user", "disable", "--now", SYSTEMD_UNIT_NAME]);
    if (existsSync(systemdUserUnitPath)) unlinkSync(systemdUserUnitPath);
    runCmd("systemctl", ["--user", "daemon-reload"]);
  }
  return {
    ok: true,
    action: "uninstall",
    dryRun,
    mechanism: "systemd-user",
    unitPath: systemdUserUnitPath,
    commands,
    detail: "Removed systemd user service",
  };
}

export function readLinuxStatus(url: string, running: boolean, pid: number | null): ServiceStatus {
  const registered = existsSync(systemdUserUnitPath);
  return {
    platform: "linux",
    registered,
    mechanism: registered ? "systemd-user" : "none",
    running,
    url,
    unitPath: registered ? systemdUserUnitPath : null,
    pid,
    detail: registered ? "systemd user unit present" : "systemd user unit not installed",
  };
}