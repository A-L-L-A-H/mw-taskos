/**
 * @moonwitness/plan-taskos — Windows Service Manager Actions
 *
 * Windows-specific install/uninstall/status for the Observatory service.
 */

import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  WINDOWS_RUN_KEY,
  WINDOWS_RUN_VALUE,
  WINDOWS_TASK_NAME,
  defaultTaskosHomeDir,
} from "./service-manager-types.js";
import { renderWindowsLauncherVbs } from "./service-manager-render.js";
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

const vbsPath = join(defaultTaskosHomeDir(), "observatory-launcher.vbs");

export function installWindowsAutostart(
  spec: ServiceSpec,
  dryRun: boolean,
  unitPath: string
): ServiceActionResult {
  const launchCmd = `wscript.exe //B //Nologo "${vbsPath}"`;
  const commands = [
    `schtasks /Create /TN ${WINDOWS_TASK_NAME} /SC ONLOGON /RL LIMITED /F /TR "${launchCmd}"`,
    `reg add "${WINDOWS_RUN_KEY}" /v ${WINDOWS_RUN_VALUE} /t REG_SZ /d "${launchCmd}" /f`,
  ];

  if (dryRun) {
    return {
      ok: true,
      action: "install",
      dryRun: true,
      mechanism: "windows-schtasks",
      unitPath,
      commands,
      detail: `dry-run: ${vbsPath}`,
    };
  }

  writeTextFile(vbsPath, renderWindowsLauncherVbs(spec));
  const schArgs = ["/Create", "/TN", WINDOWS_TASK_NAME, "/SC", "ONLOGON", "/RL", "LIMITED", "/F", "/TR", launchCmd];
  const sch = runCmd("schtasks.exe", schArgs);
  if (sch.ok) {
    return {
      ok: true,
      action: "install",
      dryRun: false,
      mechanism: "windows-schtasks",
      unitPath,
      commands: [commands[0]!],
      detail: `Scheduled Task registered (${WINDOWS_TASK_NAME})`,
    };
  }

  const regArgs = ["add", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE, "/t", "REG_SZ", "/d", launchCmd, "/f"];
  const reg = runCmd("reg.exe", regArgs);
  return {
    ok: reg.ok,
    action: "install",
    dryRun: false,
    mechanism: reg.ok ? "windows-hkcu-run" : "none",
    unitPath,
    commands,
    detail: reg.ok
      ? `HKCU Run registered (${WINDOWS_RUN_VALUE})`
      : `schtasks & reg failed: ${sch.output} | ${reg.output}`,
  };
}

export function uninstallWindows(dryRun: boolean): ServiceActionResult {
  const commands = [
    `schtasks /Delete /TN ${WINDOWS_TASK_NAME} /F`,
    `reg delete "${WINDOWS_RUN_KEY}" /v ${WINDOWS_RUN_VALUE} /f`,
  ];
  if (!dryRun) {
    runCmd("schtasks.exe", ["/Delete", "/TN", WINDOWS_TASK_NAME, "/F"]);
    runCmd("reg.exe", ["delete", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE, "/f"]);
    if (existsSync(vbsPath)) unlinkSync(vbsPath);
  }
  return {
    ok: true,
    action: "uninstall",
    dryRun,
    mechanism: "windows",
    unitPath: vbsPath,
    commands,
    detail: "Removed Windows startup entries",
  };
}

export function readWindowsStatus(url: string, running: boolean, pid: number | null): ServiceStatus {
  const sch = runCmd("schtasks.exe", ["/Query", "/TN", WINDOWS_TASK_NAME]);
  if (sch.ok) {
    return {
      platform: "win32",
      registered: true,
      mechanism: "windows-schtasks",
      running,
      url,
      unitPath: vbsPath,
      pid,
      detail: "Scheduled Task active",
    };
  }
  const reg = runCmd("reg.exe", ["query", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE]);
  if (reg.ok) {
    return {
      platform: "win32",
      registered: true,
      mechanism: "windows-hkcu-run",
      running,
      url,
      unitPath: vbsPath,
      pid,
      detail: "HKCU Run key active",
    };
  }
  return {
    platform: "win32",
    registered: false,
    mechanism: "none",
    running,
    url,
    unitPath: null,
    pid,
    detail: "Not registered for Windows auto-startup",
  };
}