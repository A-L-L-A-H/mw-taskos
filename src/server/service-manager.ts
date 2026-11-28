/**
 * Cross-Platform Auto-Startup Service Manager for Plan-TaskOS Observatory.
 * Supports Windows (ONLOGON Scheduled Task / HKCU Run + silent VBS launcher),
 * Linux (`systemd` user unit `~/.config/systemd/user/plan-taskos.service`),
 * and macOS (`launchd` LaunchAgent).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export const WINDOWS_TASK_NAME = "MoonWitness-PlanTaskOS-Observatory";
export const WINDOWS_RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const WINDOWS_RUN_VALUE = "MoonWitnessPlanTaskOS";
export const SYSTEMD_UNIT_NAME = "plan-taskos.service";
export const LAUNCHD_LABEL = "org.moonwitness.plan-taskos";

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

export function defaultPidFilePath(): string {
  return join(defaultTaskosHomeDir(), "observatory.pid");
}

export function isCompiledBinary(execPath = process.execPath): boolean {
  const base = basename(execPath).toLowerCase();
  return base !== "node" && base !== "node.exe" && base !== "bun" && base !== "bun.exe";
}

export function resolveServiceSpec(options?: {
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
  } else if (isCompiledBinary()) {
    executable = process.execPath;
  } else if (options?.cliEntryPath) {
    executable = process.execPath;
    prefixArgs = [resolve(options.cliEntryPath)];
  }

  return { host, port, executable, prefixArgs, repoRoot: options?.repoRoot };
}

function buildServeArgs(spec: ServiceSpec, daemonFlag: boolean): string[] {
  const args = [...spec.prefixArgs, "serve"];
  if (daemonFlag) args.push("--daemon", "--if-not-running");
  args.push("--host", spec.host, "--port", String(spec.port));
  if (spec.repoRoot) args.push("--repo", spec.repoRoot);
  return args;
}

function quoteSystemdArg(value: string): string {
  if (/^[A-Za-z0-9_./:-]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function quoteVbsInner(value: string): string {
  if (/^[A-Za-z0-9_./:\\-]+$/.test(value)) return value;
  return `""${value.replace(/"/g, '""')}""`;
}

export function renderWindowsLauncherVbs(spec: ServiceSpec): string {
  const exeQuoted = `""${spec.executable.replace(/"/g, '""')}""`;
  const argString = buildServeArgs(spec, true).map(quoteVbsInner).join(" ");
  return [
    "' MoonWitness Plan-TaskOS Observatory Silent Login Launcher",
    'Set sh = CreateObject("WScript.Shell")',
    `sh.Run "${exeQuoted} ${argString}", 0, False`,
    "",
  ].join("\r\n");
}

export function renderSystemdUnit(spec: ServiceSpec): string {
  const execParts = [spec.executable, ...buildServeArgs(spec, false)].map(quoteSystemdArg).join(" ");
  const workDir = spec.repoRoot ? `WorkingDirectory=${quoteSystemdArg(spec.repoRoot)}\n` : "";
  return [
    "[Unit]",
    "Description=MoonWitness Plan-TaskOS Realtime Observatory & Brain Server",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    `${workDir}ExecStart=${execParts}`,
    "Restart=on-failure",
    "RestartSec=3",
    "Environment=TASKOS_AI_BASE_URL=http://127.0.0.1:3425/v1",
    "Environment=TASKOS_AI_MODEL=group/never-stuck",
    "Environment=TASKOS_AI_API_KEY=magpie",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function renderLaunchdPlist(spec: ServiceSpec): string {
  const allArgs = [spec.executable, ...buildServeArgs(spec, false)];
  const logDir = join(defaultTaskosHomeDir(), "logs");
  const argLines = allArgs
    .map((a) => `      <string>${a.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</string>`)
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "  <dict>",
    `    <key>Label</key><string>${LAUNCHD_LABEL}</string>`,
    "    <key>ProgramArguments</key>",
    "    <array>",
    argLines,
    "    </array>",
    "    <key>RunAtLoad</key><true/>",
    "    <key>KeepAlive</key><true/>",
    `    <key>StandardOutPath</key><string>${join(logDir, "observatory.out.log")}</string>`,
    `    <key>StandardErrorPath</key><string>${join(logDir, "observatory.err.log")}</string>`,
    "  </dict>",
    "</plist>",
    "",
  ].join("\n");
}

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

function installWindowsAutostart(spec: ServiceSpec, dryRun: boolean, unitPath: string): ServiceActionResult {
  const vbsPath = join(defaultTaskosHomeDir(), "observatory-launcher.vbs");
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
    detail: reg.ok ? `HKCU Run registered (${WINDOWS_RUN_VALUE})` : `schtasks & reg failed: ${sch.output} | ${reg.output}`,
  };
}

function installLinuxAutostart(dryRun: boolean, unitContent: string, systemdPath: string): ServiceActionResult {
  const userUnitDir = join(homedir(), ".config", "systemd", "user");
  const userUnitPath = join(userUnitDir, SYSTEMD_UNIT_NAME);
  const commands = [
    `mkdir -p ${userUnitDir}`,
    "systemctl --user daemon-reload",
    `systemctl --user enable --now ${SYSTEMD_UNIT_NAME}`,
  ];
  if (dryRun) {
    return {
      ok: true,
      action: "install",
      dryRun: true,
      mechanism: "systemd-user",
      unitPath: userUnitPath,
      commands,
      detail: `dry-run: ${userUnitPath}`,
    };
  }
  writeTextFile(userUnitPath, unitContent);
  if (systemdPath !== userUnitPath) writeTextFile(systemdPath, unitContent);
  const reload = runCmd("systemctl", ["--user", "daemon-reload"]);
  const enable = reload.ok ? runCmd("systemctl", ["--user", "enable", "--now", SYSTEMD_UNIT_NAME]) : reload;
  const detail = enable.ok
    ? `systemd user unit enabled (${userUnitPath})`
    : `unit written to ${userUnitPath}; run: systemctl --user daemon-reload && systemctl --user enable --now ${SYSTEMD_UNIT_NAME}`;
  return { ok: true, action: "install", dryRun: false, mechanism: "systemd-user", unitPath: userUnitPath, commands, detail };
}

function installDarwinAutostart(spec: ServiceSpec, dryRun: boolean): ServiceActionResult {
  const plistPath = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  const commands = [`launchctl load -w "${plistPath}"`];
  if (dryRun) {
    return {
      ok: true,
      action: "install",
      dryRun: true,
      mechanism: "launchd",
      unitPath: plistPath,
      commands,
      detail: `dry-run: ${plistPath}`,
    };
  }
  mkdirSync(join(defaultTaskosHomeDir(), "logs"), { recursive: true });
  writeTextFile(plistPath, renderLaunchdPlist(spec));
  const res = runCmd("launchctl", ["load", "-w", plistPath]);
  return {
    ok: res.ok,
    action: "install",
    dryRun: false,
    mechanism: "launchd",
    unitPath: plistPath,
    commands,
    detail: res.ok ? `LaunchAgent loaded (${plistPath})` : res.output,
  };
}

export function installAutostartService(
  spec: ServiceSpec,
  options?: { readonly dryRun?: boolean; readonly writeSystemdPath?: string }
): ServiceActionResult {
  const dryRun = options?.dryRun === true;
  const systemdPath = resolve(options?.writeSystemdPath ?? join(defaultTaskosHomeDir(), SYSTEMD_UNIT_NAME));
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

export function uninstallAutostartService(options?: { readonly dryRun?: boolean }): ServiceActionResult {
  const dryRun = options?.dryRun === true;
  if (process.platform === "win32") {
    const vbsPath = join(defaultTaskosHomeDir(), "observatory-launcher.vbs");
    const commands = [
      `schtasks /Delete /TN ${WINDOWS_TASK_NAME} /F`,
      `reg delete "${WINDOWS_RUN_KEY}" /v ${WINDOWS_RUN_VALUE} /f`,
    ];
    if (!dryRun) {
      runCmd("schtasks.exe", ["/Delete", "/TN", WINDOWS_TASK_NAME, "/F"]);
      runCmd("reg.exe", ["delete", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE, "/f"]);
      if (existsSync(vbsPath)) unlinkSync(vbsPath);
    }
    return { ok: true, action: "uninstall", dryRun, mechanism: "windows", unitPath: vbsPath, commands, detail: "Removed Windows startup entries" };
  }
  if (process.platform === "linux") {
    const unitPath = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT_NAME);
    const commands = [`systemctl --user disable --now ${SYSTEMD_UNIT_NAME}`, "systemctl --user daemon-reload"];
    if (!dryRun) {
      runCmd("systemctl", ["--user", "disable", "--now", SYSTEMD_UNIT_NAME]);
      if (existsSync(unitPath)) unlinkSync(unitPath);
      runCmd("systemctl", ["--user", "daemon-reload"]);
    }
    return { ok: true, action: "uninstall", dryRun, mechanism: "systemd-user", unitPath, commands, detail: "Removed systemd user service" };
  }
  const plistPath = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  if (!dryRun) {
    runCmd("launchctl", ["unload", "-w", plistPath]);
    if (existsSync(plistPath)) unlinkSync(plistPath);
  }
  return {
    ok: true,
    action: "uninstall",
    dryRun,
    mechanism: "launchd",
    unitPath: plistPath,
    commands: [`launchctl unload -w "${plistPath}"`],
    detail: "Removed launchd agent",
  };
}

async function probeHealth(url: string): Promise<boolean> {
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

export function readPidFile(pidFilePath = defaultPidFilePath()): number | null {
  if (!existsSync(pidFilePath)) return null;
  try {
    const data = JSON.parse(readFileSync(pidFilePath, "utf8")) as { pid?: number };
    return typeof data.pid === "number" ? data.pid : null;
  } catch {
    return null;
  }
}

export function stopObservatoryDaemon(
  pidFilePath = defaultPidFilePath()
): { stopped: boolean; pid: number | null; detail: string } {
  const pid = readPidFile(pidFilePath);
  if (!pid) return { stopped: false, pid: null, detail: "No Observatory PID file found" };
  try {
    process.kill(pid);
    if (existsSync(pidFilePath)) unlinkSync(pidFilePath);
    return { stopped: true, pid, detail: `Stopped Observatory process PID ${pid}` };
  } catch (err) {
    return { stopped: false, pid, detail: `Failed to stop PID ${pid}: ${(err as Error).message}` };
  }
}

export async function getServiceStatus(spec: ServiceSpec): Promise<ServiceStatus> {
  const url = `http://${spec.host}:${spec.port}`;
  const running = await probeHealth(url);
  const pid = readPidFile();

  if (process.platform === "win32") {
    const vbsPath = join(defaultTaskosHomeDir(), "observatory-launcher.vbs");
    const sch = runCmd("schtasks.exe", ["/Query", "/TN", WINDOWS_TASK_NAME]);
    if (sch.ok) {
      return { platform: process.platform, registered: true, mechanism: "windows-schtasks", running, url, unitPath: vbsPath, pid, detail: "Scheduled Task active" };
    }
    const reg = runCmd("reg.exe", ["query", WINDOWS_RUN_KEY, "/v", WINDOWS_RUN_VALUE]);
    if (reg.ok) {
      return { platform: process.platform, registered: true, mechanism: "windows-hkcu-run", running, url, unitPath: vbsPath, pid, detail: "HKCU Run key active" };
    }
    return { platform: process.platform, registered: false, mechanism: "none", running, url, unitPath: null, pid, detail: "Not registered for Windows auto-startup" };
  }

  if (process.platform === "linux") {
    const unitPath = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT_NAME);
    const registered = existsSync(unitPath);
    return {
      platform: process.platform,
      registered,
      mechanism: registered ? "systemd-user" : "none",
      running,
      url,
      unitPath: registered ? unitPath : null,
      pid,
      detail: registered ? "systemd user unit present" : "systemd user unit not installed",
    };
  }

  const plistPath = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  const registered = existsSync(plistPath);
  return {
    platform: process.platform,
    registered,
    mechanism: registered ? "launchd" : "none",
    running,
    url,
    unitPath: registered ? plistPath : null,
    pid,
    detail: registered ? "LaunchAgent plist present" : "LaunchAgent not installed",
  };
}
