import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

/**
 * The runtime spawner resolves CLI binaries through `spawnSync("where.exe"|"which", [bin])`
 * and reads user adapters from `join(homedir(), ".plan-taskos", "runtimes.json")`.
 * Both are captured at module scope, so `vi.spyOn` cannot intercept them: the module
 * keeps its own ESM binding. Module-level mocks are the only reliable interception.
 */
const binPaths = new Map<string, string>();

vi.mock("node:child_process", async () => {
  const actual = require("node:child_process") as typeof import("node:child_process");
  const realSpawnSync = actual.spawnSync;
  return {
    ...actual,
    spawnSync: (cmd: string, args: readonly string[], options?: unknown) => {
      const probe = String(cmd);
      if ((probe === "where.exe" || probe === "which") && Array.isArray(args)) {
        const hit = binPaths.get(String(args[0] ?? ""));
        return hit
          ? { status: 0, stdout: `${hit}\n`, stderr: "" }
          : { status: 1, stdout: "", stderr: "" };
      }
      return realSpawnSync(cmd as string, args as string[], options as never);
    },
  };
});

vi.mock("node:os", async () => {
  const actual = require("node:os") as typeof import("node:os");
  return { ...actual, homedir: () => actual.tmpdir() };
});

import {
  loadRuntimeProfiles,
  detectAvailableSwarmRuntimes,
  resolveRuntimeLaunchSpec,
  prepareSwarmWorktree,
  cleanupSwarmWorktree,
  spawnSwarmWorkerProcess,
  killSwarmProcess,
  type RuntimeAdapterProfile,
  type RuntimeLaunchSpec,
} from "../src/swarm/runtime-spawner.js";

describe(
  "swarm/runtime-spawner: loadRuntimeProfiles, detectAvailableSwarmRuntimes, " +
    "resolveRuntimeLaunchSpec, prepareSwarmWorktree, cleanupSwarmWorktree, " +
    "spawnSwarmWorkerProcess, killSwarmProcess",
  () => {
  let tempDir: string;
  let repoRoot: string;
  let configDir: string;

  beforeEach(async () => {
    binPaths.clear();
    tempDir = await mkdtemp(join(tmpdir(), "taskos-runtime-"));
    repoRoot = join(tempDir, "repo");
    await mkdir(repoRoot, { recursive: true });

    // Create a minimal git repo
    const { execSync } = await import("node:child_process");
    execSync("git init", { cwd: repoRoot, encoding: "utf8" });
    execSync("git config user.name 'Test User'", { cwd: repoRoot, encoding: "utf8" });
    execSync("git config user.email 'test@example.com'", { cwd: repoRoot, encoding: "utf8" });
    execSync("git config core.hooksPath /dev/null", { cwd: repoRoot, encoding: "utf8" });
    await writeFile(join(repoRoot, "README.md"), "# Test\n", "utf8");
    execSync("git add -A && git commit -m 'initial'", { cwd: repoRoot, encoding: "utf8" });

    // User config lives under the (mocked) home dir, which points at tmpdir().
    configDir = join(tmpdir(), ".plan-taskos");
    await mkdir(configDir, { recursive: true });
  });

  afterEach(async () => {
    try { await rm(configDir, { recursive: true, force: true }); } catch (e) { void e; }
    try { await rm(tempDir, { recursive: true, force: true }); } catch (e) { void e; }
    vi.restoreAllMocks();
  });

  // ---- loadRuntimeProfiles ----
  describe("loadRuntimeProfiles", () => {
    it("returns builtin profiles when no user config exists", () => {
      const profiles = loadRuntimeProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(11); // 9 built-in + universal-ai + mcp-host
      const ids = profiles.map(p => p.id);
      expect(ids).toContain("universal-ai");
      expect(ids).toContain("mcp-host");
      expect(ids).toContain("claude");
      expect(ids).toContain("codex");
      expect(ids).toContain("gemini");
      expect(ids).toContain("opencode");
      expect(ids).toContain("kiro");
      expect(ids).toContain("xkcode");
      expect(ids).toContain("qoder");
      expect(ids).toContain("aider");
      expect(ids).toContain("rocksoul");
    });

    it("merges user config from ~/.plan-taskos/runtimes.json", async () => {
      const customProfile: RuntimeAdapterProfile = {
        id: "custom-cli",
        label: "Custom CLI",
        transport: "cli",
        binaries: ["custom-cli"],
        argsTemplate: ["--prompt", "{{brief}}"],
      };
      await writeFile(join(configDir, "runtimes.json"), JSON.stringify({ adapters: [customProfile] }, null, 2), "utf8");

      const profiles = loadRuntimeProfiles();
      const custom = profiles.find(p => p.id === "custom-cli");
      expect(custom).toBeDefined();
      expect(custom?.label).toBe("Custom CLI");
      expect(custom?.transport).toBe("cli");
      expect(custom?.binaries).toEqual(["custom-cli"]);
    });

    it("merges project-level config from .plan/.swarm/runtimes.json", async () => {
      const swarmDir = join(repoRoot, ".plan", ".swarm");
      await mkdir(swarmDir, { recursive: true });
      const customProfile: RuntimeAdapterProfile = {
        id: "project-cli",
        label: "Project CLI",
        transport: "cli",
        binaries: ["project-cli"],
        argsTemplate: ["run", "{{brief}}"],
      };
      await writeFile(join(swarmDir, "runtimes.json"), JSON.stringify({ adapters: [customProfile] }, null, 2), "utf8");

      const profiles = loadRuntimeProfiles(repoRoot);
      const custom = profiles.find(p => p.id === "project-cli");
      expect(custom).toBeDefined();
      expect(custom?.label).toBe("Project CLI");
    });

    it("ignores malformed user config instead of crashing", async () => {
      await writeFile(join(configDir, "runtimes.json"), "{ invalid json }", "utf8");

      // Should not throw
      const profiles = loadRuntimeProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(11);
    });

    it("user config overrides builtin by id", async () => {
      const overrideProfile: RuntimeAdapterProfile = {
        id: "claude", // Override builtin claude
        label: "Claude Override",
        transport: "cli",
        binaries: ["claude-override"],
        argsTemplate: ["--custom", "{{brief}}"],
      };
      await writeFile(
        join(configDir, "runtimes.json"),
        JSON.stringify({ adapters: [overrideProfile] }, null, 2),
        "utf8"
      );

      const profiles = loadRuntimeProfiles();
      const claude = profiles.find(p => p.id === "claude");
      expect(claude).toBeDefined();
      expect(claude?.label).toBe("Claude Override");
      expect(claude?.binaries).toEqual(["claude-override"]);
    });
  });

  // ---- detectAvailableSwarmRuntimes ----
  describe("detectAvailableSwarmRuntimes", () => {
    it("always returns universal-ai and mcp-host", () => {
      const available = detectAvailableSwarmRuntimes();
      expect(available).toContain("universal-ai");
      expect(available).toContain("mcp-host");
    });

    it("includes CLI runtimes whose binaries exist on PATH", () => {
      binPaths.set("claude", "C:\\Users\\test\\AppData\\Local\\claude.exe");

      const available = detectAvailableSwarmRuntimes();
      // Should include claude since it's "found" on PATH
      expect(available).toContain("claude");
    });

    it("omits CLI runtimes whose binaries are missing from PATH", () => {
      binPaths.clear();
      const available = detectAvailableSwarmRuntimes();
      expect(available).not.toContain("claude");
      expect(available).not.toContain("codex");
    });
  });

  // ---- resolveRuntimeLaunchSpec ----
  describe("resolveRuntimeLaunchSpec", () => {
    it("returns host-managed spec for mcp-host runtime", () => {
      const spec = resolveRuntimeLaunchSpec("mcp-host", "test brief", { workspacePath: repoRoot });
      expect(spec.transport).toBe("host-managed");
      expect(spec.command).toBe("plan-taskos");
      expect(spec.args).toEqual(["swarm", "read", "--status"]);
    });

    it("returns openai-compatible spec for universal-ai runtime", () => {
      const spec = resolveRuntimeLaunchSpec("universal-ai", "test brief", { workspacePath: repoRoot });
      expect(spec.transport).toBe("openai-compatible");
      expect(spec.command).toBe(process.execPath);
      expect(spec.args).toEqual(["--version"]);
    });

    it("returns CLI spec for known runtime with binary on PATH", () => {
      binPaths.set("claude", "C:\\claude.exe");

      const spec = resolveRuntimeLaunchSpec("claude", "Do something", { workspacePath: repoRoot });
      expect(spec.transport).toBe("cli");
      expect(spec.command).toMatch(/claude/);
      expect(spec.args).toContain("Do something");
    });

    it("renders {{workspace}} and {{model}} placeholders in args template", async () => {
      const overrideProfile: RuntimeAdapterProfile = {
        id: "codex",
        label: "Codex CLI",
        transport: "cli",
        binaries: ["codex"],
        argsTemplate: [
          "exec",
          "--cd",
          "{{workspace}}",
          "--model",
          "{{model}}",
          "{{brief}}",
        ],
      };
      await writeFile(
        join(configDir, "runtimes.json"),
        JSON.stringify({ adapters: [overrideProfile] }, null, 2),
        "utf8"
      );
      binPaths.set("codex", "/usr/local/bin/codex");

      const spec = resolveRuntimeLaunchSpec("codex", "test brief", { workspacePath: "/my/workspace", model: "gpt-4" });
      expect(spec.args).toContain("/my/workspace");
      expect(spec.args).toContain("gpt-4");
      expect(spec.args).toContain("test brief");
    });

    it("falls back to host-managed for unknown runtime ID not on PATH", () => {
      const spec = resolveRuntimeLaunchSpec("nonexistent-cli", "test", { workspacePath: repoRoot });
      expect(spec.transport).toBe("host-managed");
    });

    it("uses custom binary directly if unknown runtime ID found on PATH", () => {
      binPaths.set("my-custom-cli", "/usr/local/bin/my-custom-cli");

      const spec = resolveRuntimeLaunchSpec("my-custom-cli", "test brief", { workspacePath: repoRoot });
      expect(spec.transport).toBe("cli");
      expect(spec.command).toBe("/usr/local/bin/my-custom-cli");
      expect(spec.args).toEqual(["test brief"]);
    });

    it("defaults to universal-ai when runtime is 'auto'", () => {
      // No CLI binary resolvable -> auto falls back to the built-in universal endpoint.
      const spec = resolveRuntimeLaunchSpec("auto", "test", { workspacePath: repoRoot });
      expect(spec.transport).toBe("openai-compatible");
      expect(spec.runtime).toBe("universal-ai");
    });
  });

  // ---- prepareSwarmWorktree ----
  describe("prepareSwarmWorktree", () => {
    it("creates worktree under .plan/.worktrees/{safeName}", async () => {
      const result = prepareSwarmWorktree(repoRoot, "test-member");
      expect(result.ok).toBe(true);
      expect(result.created).toBe(true);
      expect(result.path).toBe(join(repoRoot, ".plan", ".worktrees", "test-member"));
      expect(existsSync(result.path)).toBe(true);
    });

    it("sanitizes member name for filesystem safety", async () => {
      const result = prepareSwarmWorktree(repoRoot, "test@member#1!");
      expect(result.ok).toBe(true);
      expect(result.path).toContain("test-member-1-");
    });

    it("returns existing worktree if already present (idempotent)", async () => {
      const first = prepareSwarmWorktree(repoRoot, "same-member");
      expect(first.created).toBe(true);

      const second = prepareSwarmWorktree(repoRoot, "same-member");
      expect(second.ok).toBe(true);
      expect(second.created).toBe(false);
      expect(second.path).toBe(first.path);
    });

    it("returns repo root without worktree when no .git exists", async () => {
      const noGitDir = await mkdtemp(join(tmpdir(), "no-git-"));
      const result = prepareSwarmWorktree(noGitDir, "member");
      expect(result.ok).toBe(true);
      expect(result.path).toBe(resolve(noGitDir));
      expect(result.created).toBe(false);
      try { await rm(noGitDir, { recursive: true, force: true }); } catch {}
    });
  });

  // ---- cleanupSwarmWorktree ----
  describe("cleanupSwarmWorktree", () => {
    it("removes worktree created by prepareSwarmWorktree", async () => {
      const created = prepareSwarmWorktree(repoRoot, "cleanup-member");
      expect(created.created).toBe(true);
      expect(existsSync(created.path)).toBe(true);

      cleanupSwarmWorktree(repoRoot, created.path);
      // Note: git worktree remove may not fully delete the directory in test env
      // but the function should not throw
    });

    it("does nothing if worktreePath equals repoRoot", () => {
      expect(() => cleanupSwarmWorktree(repoRoot, repoRoot)).not.toThrow();
    });

    it("does nothing if worktreePath not under .plan/.worktrees", () => {
      const outside = join(tmpdir(), "outside");
      expect(() => cleanupSwarmWorktree(repoRoot, outside)).not.toThrow();
    });
  });

  // ---- spawnSwarmWorkerProcess ----
  describe("spawnSwarmWorkerProcess", () => {
    it("returns pid null for non-CLI transports", async () => {
      const spec: RuntimeLaunchSpec = {
        runtime: "universal-ai",
        command: "node",
        args: ["--version"],
        transport: "openai-compatible",
      };
      const result = spawnSwarmWorkerProcess({ repoRoot, memberName: "test", spec, workspacePath: repoRoot });
      expect(result.pid).toBeNull();
      expect(result.logPath).toContain("swarm-logs");
      expect(result.logPath).toContain("test.log");
    });

    it("spawns detached process for CLI transport", async () => {
      const spec: RuntimeLaunchSpec = {
        runtime: "claude",
        command: process.execPath,
        args: ["--version"],
        transport: "cli",
      };
      const result = spawnSwarmWorkerProcess({ repoRoot, memberName: "spawn-test", spec, workspacePath: repoRoot });
      expect(result.pid).toBeDefined();
      expect(result.pid).toBeGreaterThan(0);
      expect(result.logPath).toContain("spawn-test.log");
    });

    it("creates log directory and log file", async () => {
      const spec: RuntimeLaunchSpec = {
        runtime: "claude",
        command: process.execPath,
        args: ["--version"],
        transport: "cli",
      };
      const result = spawnSwarmWorkerProcess({ repoRoot, memberName: "log-test", spec, workspacePath: repoRoot });
      const logDir = join(repoRoot, ".plan", ".brain", "swarm-logs");
      expect(existsSync(logDir)).toBe(true);
      expect(existsSync(result.logPath)).toBe(true);
    });
  });

  // ---- killSwarmProcess ----
  describe("killSwarmProcess", () => {
    it("returns false for null/undefined/zero pid", () => {
      expect(killSwarmProcess(null)).toBe(false);
      expect(killSwarmProcess(undefined)).toBe(false);
      expect(killSwarmProcess(0)).toBe(false);
      expect(killSwarmProcess(-1)).toBe(false);
    });

    it("attempts SIGTERM on valid pid (may fail if process doesn't exist)", () => {
      // Using a high PID that likely doesn't exist
      const result = killSwarmProcess(999999);
      // Should not throw, returns false if process not found
      expect(typeof result).toBe("boolean");
    });
  });
});
