/**
 * Pure renderers for auto-start service definitions (VBS launcher, systemd unit, launchd plist).
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { LAUNCHD_LABEL, SYSTEMD_UNIT_NAME, defaultTaskosHomeDir, type ServiceSpec } from "./service-manager-types.js";

export function defaultTaskosHomeDirExport(): string {
  return defaultTaskosHomeDir();
}

export function buildServeArgs(spec: ServiceSpec, daemonFlag: boolean): string[] {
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

export const SYSTEMD_UNIT_PATH = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT_NAME);
export const LAUNCHD_PLIST_PATH = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
