/**
 * Unified Owner & AI Agent Onboarding (`plan-taskos setup`) and OS Autostart Service CLI (`plan-taskos service`).
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openBrowserUrl } from "./cli-commands-serve.js";
import { probeAiProvider } from "./server/ai-advisor.js";
import { detectAgentEcosystem, syncEcosystemSkillsAndSteering } from "./swarm/agent-ecosystem.js";
import {
  defaultPidFilePath,
  defaultTaskosHomeDir,
  getServiceStatus,
  installAutostartService,
  isCompiledBinary,
  renderSystemdUnit,
  resolveServiceSpec,
  renderWindowsLauncherVbs,
  stopObservatoryDaemon,
  uninstallAutostartService,
} from "./server/service-manager.js";
import {
  defaultRegistryPath,
  pickDefaultWorkspace,
  saveRegistry,
  scanOsWorkspaces,
} from "./server/workspace-registry.js";

export interface SetupCliArgs {
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

function writeJsonFile(filePath: string, payload: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function findSkillSourceDir(cliEntryPath: string, activeWorkspace: string): string | null {
  const candidates = [
    resolve(dirname(cliEntryPath), "..", "skill"),
    resolve(dirname(cliEntryPath), "skill"),
    resolve(activeWorkspace, "mw-taskos", "skill"),
    resolve(activeWorkspace, "skill"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "SKILL.md"))) return dir;
  }
  return null;
}

function printSetupSummary(summary: Record<string, unknown>, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  const s = summary as {
    dryRun: boolean;
    activeWorkspace: string;
    workspacesCount: number;
    ai: { online: boolean; provider: string; baseUrl: string; model: string };
    skills: { synced: boolean; targets: string[]; steeringTargets?: string[]; mcpTargets?: string[] };
    ecosystemCount?: number;
    mcpConfigPath: string;
    service: { mechanism: string; unitPath: string | null; detail: string };
    observatory: { ok: boolean; url: string; alreadyRunning?: boolean };
  };
  const aiState = s.ai.online
    ? `ONLINE (${s.ai.provider} @ ${s.ai.baseUrl}, model=${s.ai.model})`
    : `belum ada (opsional — semua fitur buku gambar jalan normal tanpa AI lokal)`;
  const serviceState = s.service.mechanism;
  const observatoryState = s.observatory.ok
    ? (s.observatory.alreadyRunning ? "sudah nyala" : "baru dinyalakan")
    : "berhenti";
  const lines = [
    `Kotak Crayon siap! plan-taskos setup (${s.dryRun ? "dry-run" : "completed"})`,
    `  [Kelas]       : ${s.workspacesCount} folder ketemu | aktif=${s.activeWorkspace}`,
    `  [Asisten AI]  : ${aiState}`,
    `  [Buku Skill]  : ${s.skills.synced ? "dibagikan" : "dilewati"} (${s.skills.targets.join(", ") || "kosong"})`,
    `  [Aturan Main] : ${(s.skills.steeringTargets ?? []).join(", ") || "kosong"}`,
    `  [24 Crayon]   : ${s.ecosystemCount ?? 0} IDE/agen AI terdeteksi & siap pakai`,
    `  [Colokan MCP] : ${s.mcpConfigPath}`,
    `  [Autostart]   : ${serviceState} (${s.service.detail})`,
    `  [Systemd]     : ${s.service.unitPath ?? "dilewati"}`,
    `  [Pameran]     : ${s.observatory.url}/?tab=riot (${observatoryState})`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function waitForHealth(url: string, attempts = 20): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    try {
      const res = await fetch(`${url}/healthz`, { signal: controller.signal });
      if (res.ok) return true;
    } catch {
      // Retry until timeout.
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function ensureDaemonRunning(options: {
  readonly host: string;
  readonly port: number;
  readonly repoRoot: string;
  readonly cliEntryPath: string;
}): Promise<{ ok: boolean; alreadyRunning: boolean; url: string }> {
  const url = `http://${options.host}:${options.port}`;
  if (await waitForHealth(url, 1)) {
    return { ok: true, alreadyRunning: true, url };
  }

  const spec = resolveServiceSpec({ host: options.host, port: options.port, repoRoot: options.repoRoot, cliEntryPath: options.cliEntryPath });
  
  if (process.platform === "win32") {
    // On Windows, use the VBS launcher which properly detaches
    const vbsPath = join(defaultTaskosHomeDir(), "observatory-launcher.vbs");
    const vbsContent = renderWindowsLauncherVbs(spec);
    mkdirSync(dirname(vbsPath), { recursive: true });
    writeFileSync(vbsPath, vbsContent, "utf8");
    
    spawnSync("wscript.exe", ["//B", "//Nologo", vbsPath], { windowsHide: true });
    
    const ready = await waitForHealth(url, 30);
    return { ok: ready, alreadyRunning: false, url };
  }

  const args = isCompiledBinary()
    ? ["serve", "--host", options.host, "--port", String(options.port), "--repo", options.repoRoot]
    : [
        options.cliEntryPath,
        "serve",
        "--host",
        options.host,
        "--port",
        String(options.port),
        "--repo",
        options.repoRoot,
      ];
  const child = spawn(process.execPath, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  const ready = await waitForHealth(url, 20);
  return { ok: ready, alreadyRunning: false, url };
}

export async function cmdSetup(
  explicitRepo: string | undefined,
  args: SetupCliArgs,
  cliEntryPath: string,
  json: boolean
): Promise<void> {
  const dryRun = args.flags["dry-run"] === true;
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const port = args.flags.port ? Number(args.flags.port) : 4550;

  if (args.flags.uninstall === true) {
    const svc = uninstallAutostartService({ dryRun });
    const stopped = dryRun
      ? { stopped: false, pid: null, detail: "dry-run" }
      : stopObservatoryDaemon(defaultPidFilePath());
    const payload = { ok: svc.ok, uninstalled: true, dryRun, service: svc, daemon: stopped };
    if (json) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stdout.write(`${svc.detail}; ${stopped.detail}\n`);
    }
    return;
  }

  const registry = scanOsWorkspaces();
  const regPath = defaultRegistryPath();
  if (!dryRun) saveRegistry(registry, regPath);
  const activeWorkspace = pickDefaultWorkspace(registry, explicitRepo);

  const aiStatus = await probeAiProvider();
  const homeDir = defaultTaskosHomeDir();
  const configPath = join(homeDir, "config.json");
  if (!dryRun) {
    writeJsonFile(configPath, {
      host,
      port,
      activeWorkspace,
      ai: { baseUrl: aiStatus.baseUrl, model: aiStatus.model, provider: aiStatus.provider },
      updatedAt: new Date().toISOString(),
    });
  }

  const skillSource = findSkillSourceDir(cliEntryPath, activeWorkspace);
  const spec = resolveServiceSpec({ host, port, repoRoot: activeWorkspace, cliEntryPath });
  const mcpArgs = [...spec.prefixArgs, "mcp", "--allow-write", "--repo", activeWorkspace];
  const skills = await syncEcosystemSkillsAndSteering({
    skillSource,
    mcpServerSpec: { command: spec.executable, args: mcpArgs },
    dryRun,
  });
  const ecosystemInstalledCount = detectAgentEcosystem().filter((a) => a.installed).length;

  const mcpConfigPath = join(homeDir, "mcp.json");
  if (!dryRun) {
    writeJsonFile(mcpConfigPath, {
      mcpServers: {
        "plan-taskos": {
          command: spec.executable,
          args: mcpArgs,
        },
      },
    });
  }

  const writeSystemdPath = args.flags["write-systemd"] as string | undefined;
  const skipService = args.flags["no-service"] === true;
  const service = skipService
    ? {
        ok: true,
        action: "skip",
        dryRun,
        mechanism: "skipped",
        unitPath: null,
        commands: [],
        detail: "--no-service set",
      }
    : installAutostartService(spec, { dryRun, writeSystemdPath });

  const skipStart = args.flags["no-start"] === true || dryRun;
  const observatory = skipStart
    ? { ok: false, alreadyRunning: false, url: `http://${host}:${port}` }
    : await ensureDaemonRunning({ host, port, repoRoot: activeWorkspace, cliEntryPath });

  if (!json && !dryRun && !skipStart && observatory.ok && args.flags["no-open"] !== true) {
    openBrowserUrl(`${observatory.url}/?tab=riot`);
  }

  printSetupSummary(
    {
      ok: service.ok && (skipStart || observatory.ok),
      dryRun,
      activeWorkspace,
      workspacesCount: registry.entries.length,
      registryPath: regPath,
      configPath,
      mcpConfigPath,
      ai: { online: aiStatus.online, provider: aiStatus.provider, baseUrl: aiStatus.baseUrl, model: aiStatus.model },
      skills,
      ecosystemCount: ecosystemInstalledCount,
      service,
      observatory,
    },
    json
  );
}

export async function cmdService(
  explicitRepo: string | undefined,
  args: SetupCliArgs,
  cliEntryPath: string,
  json: boolean
): Promise<void> {
  const action = args.positional[0] ?? "status";
  const host = (args.flags.host as string | undefined) ?? "127.0.0.1";
  const port = args.flags.port ? Number(args.flags.port) : 4550;
  const dryRun = args.flags["dry-run"] === true;
  const repoRoot = explicitRepo ? resolve(explicitRepo) : undefined;
  const spec = resolveServiceSpec({ host, port, repoRoot, cliEntryPath });

  if (action === "print-systemd") {
    process.stdout.write(renderSystemdUnit(spec));
    return;
  }
  if (action === "install") {
    const res = installAutostartService(spec, {
      dryRun,
      writeSystemdPath: args.flags["write-systemd"] as string | undefined,
    });
    process.stdout.write(`${json ? JSON.stringify(res, null, 2) : `${res.mechanism}: ${res.detail}`}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }
  if (action === "uninstall") {
    const res = uninstallAutostartService({ dryRun });
    process.stdout.write(`${json ? JSON.stringify(res, null, 2) : res.detail}\n`);
    return;
  }
  if (action === "start") {
    const active = repoRoot ?? pickDefaultWorkspace(scanOsWorkspaces({ roots: [process.cwd()] }));
    const res = await ensureDaemonRunning({ host, port, repoRoot: active, cliEntryPath });
    process.stdout.write(`${json ? JSON.stringify(res, null, 2) : `observatory ${res.url} ok=${res.ok}`}\n`);
    if (!res.ok) process.exitCode = 1;
    return;
  }
  if (action === "stop") {
    const res = stopObservatoryDaemon(defaultPidFilePath());
    process.stdout.write(`${json ? JSON.stringify(res, null, 2) : res.detail}\n`);
    return;
  }

  const status = await getServiceStatus(spec);
  if (json) {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    return;
  }
  const pid = status.pid ?? "none";
  const registeredAs = status.registered ? status.mechanism : "unregistered";
  const line = `service=${registeredAs} | running=${status.running} | url=${status.url}` +
    ` | pid=${pid} | ${status.detail}`;
  process.stdout.write(`${line}\n`);
}
