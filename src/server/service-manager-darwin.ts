/**
 * @moonwitness/plan-taskos — macOS Service Manager Actions
 *
 * macOS-specific (launchd LaunchAgent) install/uninstall/status for the Observatory service.
 */

import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  LAUNCHD_PLIST_PATH,
  defaultTaskosHomeDir,
} from "./service-manager-types.js";
import { renderLaunchdPlist } from "./service-manager-render.js";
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

const launchdPlistPath = join(
  homedir(),
  "Library",
  "LaunchAgents",
  `${LAUNCHD_PLIST_PATH.split(/[\\/]/).pop()}`
);

export function installDarwinAutostart(spec: ServiceSpec, dryRun: boolean): ServiceActionResult {
  const commands = [`launchctl load -w "${launchdPlistPath}"`];
  if (dryRun) {
    return {
      ok: true,
      action: "install",
      dryRun: true,
      mechanism: "launchd",
      unitPath: launchdPlistPath,
      commands,
      detail: `dry-run: ${launchdPlistPath}`,
    };
  }
  mkdirSync(join(defaultTaskosHomeDir(), "logs"), { recursive: true });
  writeTextFile(launchdPlistPath, renderLaunchdPlist(spec));
  const res = runCmd("launchctl", ["load", "-w", launchdPlistPath]);
  return {
    ok: res.ok,
    action: "install",
    dryRun: false,
    mechanism: "launchd",
    unitPath: launchdPlistPath,
    commands,
    detail: res.ok ? `LaunchAgent loaded (${launchdPlistPath})` : res.output,
  };
}

export function uninstallDarwin(dryRun: boolean): ServiceActionResult {
  if (!dryRun) {
    runCmd("launchctl", ["unload", "-w", launchdPlistPath]);
    if (existsSync(launchdPlistPath)) unlinkSync(launchdPlistPath);
  }
  return {
    ok: true,
    action: "uninstall",
    dryRun,
    mechanism: "launchd",
    unitPath: launchdPlistPath,
    commands: [`launchctl unload -w "${launchdPlistPath}"`],
    detail: "Removed launchd agent",
  };
}

export function readDarwinStatus(url: string, running: boolean, pid: number | null): ServiceStatus {
  const registered = existsSync(launchdPlistPath);
  return {
    platform: "darwin",
    registered,
    mechanism: registered ? "launchd" : "none",
    running,
    url,
    unitPath: registered ? launchdPlistPath : null,
    pid,
    detail: registered ? "LaunchAgent plist present" : "LaunchAgent not installed",
  };
}