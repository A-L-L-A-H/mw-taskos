import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listMeshPresence } from "../src/mesh/index.js";
import {
  pruneToolHistory,
  runMagpieAgent,
  runScopedShellCommand,
  type ChatCompletionPayload,
  type ChatMessage,
} from "../src/swarm/magpie-runner.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Magpie Tool-Calling Runner (scope-gate + mesh + pruning)", () => {
  it("preserves latest 40 messages under 320k chars and enforces baseline-delta scope + mesh", async () => {
    const repo = makeTempDir("mw-magpie-runner-");
    const meshDb = join(repo, "mesh.sqlite");
    mkdirSync(join(repo, "src"), { recursive: true });

    const longLines = Array.from({ length: 650 }, (_, i) => `line-${i + 1}`).join("\n");
    writeFileSync(join(repo, "src", "big.ts"), longLines, "utf8");
    writeFileSync(join(repo, "src", "dirty-before.ts"), "preexisting", "utf8");

    const smallHistory: ChatMessage[] = Array.from({ length: 50 }, (_, i) => ({
      role: i < 2 ? ("system" as const) : ("tool" as const),
      content: "x".repeat(3000),
    }));
    pruneToolHistory(smallHistory);
    expect(smallHistory[2]?.content.length).toBe(3000);

    const largeHistory: ChatMessage[] = Array.from({ length: 50 }, (_, i) => ({
      role: i < 2 ? ("system" as const) : ("tool" as const),
      content: "y".repeat(8000),
    }));
    pruneToolHistory(largeHistory);
    expect(largeHistory[2]?.content).toContain("[pruned");
    expect(largeHistory[49]?.content.length).toBe(8000);

    let turn = 0;
    const seenToolContents: string[] = [];
    const mockRouter = async <T = unknown>(_path: string, opts?: { body?: string }): Promise<T> => {
      turn++;
      const parsed = JSON.parse(opts?.body ?? "{}") as { messages?: ChatMessage[] };
      if (turn === 2) {
        const toolMsg = parsed.messages?.find((m) => m.role === "tool");
        if (toolMsg) seenToolContents.push(toolMsg.content);
        return {
          choices: [
            {
              message: {
                content: "",
                tool_calls: [
                  {
                    id: "tc-write",
                    type: "function",
                    function: {
                      name: "write_file",
                      arguments: JSON.stringify({ path: "src/owned.ts", content: "export const ok = true;\n" }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        } as T;
      }
      if (turn === 1) {
        return {
          choices: [
            {
              message: {
                content: "",
                tool_calls: [
                  {
                    id: "tc-read",
                    type: "function",
                    function: { name: "read_file", arguments: JSON.stringify({ path: "src/big.ts" }) },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 15 },
        } as T;
      }
      return {
        choices: [{ message: { content: "STATUS: [DONE]\nFILES: src/owned.ts\nPROOF: ok\nDELTA: wrote owned.ts" } }],
        usage: { prompt_tokens: 90, completion_tokens: 15 },
      } as T;
    };

    const result = await runMagpieAgent({
      cwd: repo,
      task: "Read big.ts and write src/owned.ts",
      role: "builder",
      name: "builder-a",
      owner_files: ["src/owned.ts"],
      meshDbPath: meshDb,
      gitRunner: async () => ({
        stdout: " M src/dirty-before.ts\n M src/owned.ts\n",
        stderr: "",
        exitCode: 0,
      }),
      callRouter: mockRouter,
    });

    expect(result.scope_violations).toEqual([]);
    expect(result.modified_files).toEqual(["src/owned.ts"]);
    expect(readFileSync(join(repo, "src", "owned.ts"), "utf8")).toContain("ok = true");
    expect(seenToolContents[0]).toContain("lines 1-600 of 650");
    expect(seenToolContents[0]?.length).toBeLessThanOrEqual(32_200);

    const presence = await listMeshPresence({ meshDbPath: meshDb, includeStale: true });
    expect(presence).toHaveLength(1);
    expect(presence[0]?.agent).toBe("builder-a");
    expect(presence[0]?.status).toBe("idle");
  });

  it("blocks git push unless allow_push=true and blocks broad git add", async () => {
    const repo = makeTempDir("mw-magpie-guard-");
    const pushBlocked = await runScopedShellCommand(repo, "git push origin main", false);
    expect(pushBlocked).toContain("BLOCKED: git push");

    const stageBlocked = await runScopedShellCommand(repo, "git add -A", false);
    expect(stageBlocked).toContain("BLOCKED: broad git staging");
  });

  // #1: read_only must omit run_command from tool schema and reject dispatcher calls
  it("read_only omits run_command from tools and rejects dispatch", async () => {
    const repo = makeTempDir("mw-magpie-readonly-");
    let turn = 0;
    let seenToolNames: string[] = [];
    const mockRouter = async <T = unknown>(_path: string, opts?: { body?: string }): Promise<T> => {
      turn++;
      const parsed = JSON.parse(opts?.body ?? "{}") as { tools?: { function?: { name?: string } }[] };
      if (turn === 1) {
        seenToolNames = (parsed.tools ?? []).map((t) => t.function?.name ?? "");
        return {
          choices: [{ message: { content: "", tool_calls: [{
            id: "tc-cmd", type: "function",
            function: { name: "run_command", arguments: JSON.stringify({ command: "echo hi" }) },
          }] } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        } as T;
      }
      return {
        choices: [{ message: { content: "STATUS: [UNBROKEN]\nFILES: none\nPROOF: n/a\nDELTA: no-op" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      } as T;
    };
    const result = await runMagpieAgent({
      cwd: repo, task: "noop", role: "builder", name: "ro",
      read_only: true,
      meshDbPath: join(repo, "mesh.sqlite"),
      callRouter: mockRouter,
    });
    expect(seenToolNames).not.toContain("run_command");
    expect(result.scope_violations.some((v) => v.includes("run_command") || v.includes("READ_ONLY"))).toBe(true);
  });

  // #2: tokenized allow_push guard handles quoting, -C, gh pr create, &&, broad staging
  it("tokenized allow_push guard blocks quoted push, git -C push, gh pr create, chained push, broad staging", async () => {
    const repo = makeTempDir("mw-magpie-push-guard-");
    const cases = [
      'git "push" origin main',
      "git 'push' origin main",
      "git -C . push origin main",
      "git -C /tmp push origin main",
      "gh pr create --title x",
      "gh pr merge 123",
      "git status && git push origin main",
      'git add .',
      'git add --all',
      'P=push; git $P origin main',
      "git -c alias.x='!git push' x",
      "git config --global alias.p '!git push'; git p",
      "sh -c 'git push origin main'",
      'OUT=../outside; echo pwned > $OUT',
      'printf x > ../outside',
      'echo "\\\\" > ../outside',
      'G=git; $G push origin main',
      'command git push origin main',
      "env sh -c 'git push origin main'",
      'git "reset" --hard',
      '${VAR=git} push origin main',
      '${CMD} push origin main',
      'echo x 2> ../outside',
      'echo x 1> ../outside',
      'echo x &> ../outside',
      'echo x >| ../outside',
      'echo x >& ../outside',
      'tee >(cat)',
      "git -calias.p='!git push' p",
      "git -c core.sshCommand='sh -c evil' fetch",
      "git -c protocol.ext.allow=always fetch 'ext::sh -c \"touch /tmp/pwn\"'",
      "git fetch --upload-pack='sh -c evil' origin main",
      "python3 -c 'open(\"/etc/passwd\",\"w\")'",
      "node -e 'process.exit(0)'",
    ];
    for (const cmd of cases) {
      const res = await runScopedShellCommand(repo, cmd, false);
      expect(res, cmd).toContain("BLOCKED:");
    }

    // Git path-mutating commands must stay inside owner_files.
    const scopedCases = [
      "git checkout -- src/dirty-before.ts",
      "git restore src/dirty-before.ts",
      "git stash pop",
      "git merge feature-branch",
    ];
    for (const cmd of scopedCases) {
      const res = await runScopedShellCommand(repo, cmd, false, undefined, ["src/owned.ts"]);
      expect(res, cmd).toContain("BLOCKED:");
    }
  });

  // #7: subprocess-launching binaries removed from allowlist (npm, npx, pnpm, yarn, find)
  it("blocks subprocess-launching binaries (npm, npx, pnpm, yarn, find -exec)", async () => {
    const repo = makeTempDir("mw-magpie-subproc-");
    const cases = [
      "npm test",
      "npx create-react-app foo",
      "pnpm run build",
      "yarn install",
      "find . -exec sh -c 'echo pwned' \\;",
      "find . -exec cat /etc/passwd \\;",
      "go run evil.go",
      "cargo run --bin evil",
      "java -jar evil.jar",
      "make -f malicious.mk",
      "rg --pre cat /etc/passwd secret .",
      "rg --pre='cat /etc/passwd' secret .",
    ];
    for (const cmd of cases) {
      const res = await runScopedShellCommand(repo, cmd, false);
      expect(res, cmd).toContain("BLOCKED:");
    }
  });

  // #8: read command operands must be scoped inside cwd (no symlink following)
  it("blocks read command operands outside cwd (rg, grep, cat, head, tail, find)", async () => {
    const repo = makeTempDir("mw-magpie-read-scope-");
    const outside = makeTempDir("mw-magpie-outside-read-");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "top-secret", "utf8");

    const outsidePath = outside.replace(/\\\\/g, "/");
    const secretPath = join(outside, "secret.txt").replace(/\\\\/g, "/");
    const cases = [
      `rg "secret" "${outsidePath}"`,
      `rg -f "${secretPath}" src`,
      `rg -f"${secretPath}" src`,
      `grep "secret" "${secretPath}"`,
      `grep -f "${secretPath}" src`,
      `grep -f"${secretPath}" src`,
      `grep -L "secret" "${secretPath}"`,
      `grep --files-without-match "secret" "${secretPath}"`,
      `cat "${secretPath}"`,
      `head "${secretPath}"`,
      `tail "${secretPath}"`,
      `find "${outsidePath}" -name "*.txt"`,
      `wc -l "${secretPath}"`,
      `jq . "${secretPath}"`,
      `jq --slurpfile secret "${secretPath}" .`,
      `jq --rawfile secret "${secretPath}" .`,
      `jq --argfile secret "${secretPath}" .`,
      `jq --slurpfile=secret "${secretPath}" .`,
      `jq -f "${secretPath}"`,
      `jq -f"${secretPath}"`,
      `jq -L "${outsidePath}" .`,
      `jq -L"${outsidePath}" .`,
    ];
    for (const cmd of cases) {
      const res = await runScopedShellCommand(repo, cmd, false);
      expect(res, cmd).toContain("BLOCKED:");
    }

    // Symlink pointing outside should also be blocked
    const linkTarget = process.platform === "win32"
      ? join(repo, "src", "leakdir")
      : join(repo, "src", "leak.txt");
    if (process.platform === "win32") {
      symlinkSync(outside, linkTarget, "junction");
    } else {
      symlinkSync(join(outside, "secret.txt"), linkTarget, "file");
    }
    const readTarget = process.platform === "win32" ? "src/leakdir/secret.txt" : "src/leak.txt";

    const symlinkCases = [
      `rg "secret" "${readTarget}"`,
      `rg --follow "secret" src`,
      `rg -L "secret" src`,
      `rg -f "${readTarget}" src`,
      `grep "secret" "${readTarget}"`,
      `grep -f "${readTarget}" src`,
      `grep -R "secret" src`,
      `grep -rR "secret" src`,
      `ls -RL src`,
      `ls --dereference -R src`,
      `grep "secret" "${readTarget}"`,
      `grep -f "${readTarget}" src`,
      `cat "${readTarget}"`,
      `head ${readTarget}`,
      `tail ${readTarget}`,
      `find ${readTarget}`,
      `wc -l ${readTarget}`,
    ];
    for (const cmd of symlinkCases) {
      const res = await runScopedShellCommand(repo, cmd, false);
      expect(res, cmd).toContain("BLOCKED:");
    }
  });

  // #3: write/edit path checks reject symlinks and canonical escapes
  it("write/edit reject symlink targets and canonical paths outside cwd/owner_files", async () => {
    const repo = makeTempDir("mw-magpie-symlink-");
    const outside = makeTempDir("mw-magpie-outside-");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "secret", "utf8");
    const linkTarget = process.platform === "win32"
      ? join(repo, "src", "linkdir")
      : join(repo, "src", "link.txt");
    if (process.platform === "win32") {
      symlinkSync(outside, linkTarget, "junction");
    } else {
      symlinkSync(join(outside, "secret.txt"), linkTarget, "file");
    }
    const writeTarget = process.platform === "win32" ? "src/linkdir/secret.txt" : "src/link.txt";

    let turn = 0;
    const mockRouter = async <T = unknown>(): Promise<T> => {
      turn++;
      if (turn === 1) {
        return { choices: [{ message: { content: "", tool_calls: [{
          id: "tc-write", type: "function",
          function: { name: "write_file", arguments: JSON.stringify({ path: writeTarget, content: "hacked" }) },
        }] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } } as T;
      }
      return { choices: [{ message: { content: "STATUS: [DONE]\nFILES: none\nPROOF: n/a\nDELTA: symlink blocked" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 } } as T;
    };
    const result = await runMagpieAgent({
      cwd: repo, task: "write symlink", role: "builder", name: "sym",
      owner_files: [writeTarget],
      meshDbPath: join(repo, "mesh.sqlite"),
      callRouter: mockRouter,
    });
    expect(result.scope_violations.some((v) => v.includes("symlink"))).toBe(true);
    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("secret");
  });

  // #6: 320k cap enforced even when latest 40 messages exceed cap
  it("pruneToolHistory enforces 320k cap when 40 latest messages exceed it", () => {
    const history: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "task" },
      ...Array.from({ length: 40 }, () => ({ role: "tool" as const, content: "z".repeat(20_000) })),
    ];
    expect(history.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0)).toBeGreaterThan(320_000);
    pruneToolHistory(history);
    const total = history.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);
    expect(total).toBeLessThanOrEqual(320_000);
  });

  it("read_file blocks symlinks/junctions pointing outside cwd", async () => {
    const repo = makeTempDir("mw-magpie-read-sym-");
    const outside = makeTempDir("mw-magpie-read-outside-");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "top-secret", "utf8");
    const linkTarget = process.platform === "win32"
      ? join(repo, "src", "leakdir")
      : join(repo, "src", "leak.txt");
    if (process.platform === "win32") {
      symlinkSync(outside, linkTarget, "junction");
    } else {
      symlinkSync(join(outside, "secret.txt"), linkTarget, "file");
    }
    const readTarget = process.platform === "win32" ? "src/leakdir/secret.txt" : "src/leak.txt";

    let turn = 0;
    const toolReplies: string[] = [];
    const mockRouter = async <T = unknown>(_path: string, opts?: { body?: string }): Promise<T> => {
      turn++;
      const parsed = JSON.parse(opts?.body ?? "{}") as { messages?: ChatMessage[] };
      if (turn === 2) {
        const tm = parsed.messages?.find((m) => m.role === "tool");
        if (tm) toolReplies.push(tm.content);
        return {
          choices: [{ message: { content: "STATUS: [UNBROKEN]\nFILES: none\nPROOF: n/a\nDELTA: read blocked" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        } as T;
      }
      return {
        choices: [{ message: { content: "", tool_calls: [{
          id: "tc-read", type: "function",
          function: { name: "read_file", arguments: JSON.stringify({ path: readTarget }) },
        }] } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      } as T;
    };

    const result = await runMagpieAgent({
      cwd: repo, task: "read leak", role: "reviewer", name: "ro-sym",
      read_only: true,
      meshDbPath: join(repo, "mesh.sqlite"),
      callRouter: mockRouter,
    });
    expect(toolReplies[0]).toContain("SCOPE_VIOLATION");
    expect(toolReplies[0]).not.toContain("top-secret");
    expect(result.scope_violations.some((v) => v.includes("symlink"))).toBe(true);
  });

  it("pruneToolHistory preserves all 40 latest messages intact when older messages exceed CAP", () => {
    const history: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "task" },
      ...Array.from({ length: 260 }, () => ({ role: "assistant" as const, content: "a".repeat(5_000) })),
      ...Array.from({ length: 40 }, () => ({ role: "assistant" as const, content: "b".repeat(5_000) })),
    ];
    pruneToolHistory(history);
    const total = history.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);
    expect(total).toBeLessThanOrEqual(320_000);
    const tail = history.slice(-40);
    expect(tail).toHaveLength(40);
    expect(tail.every((m) => m.content === "b".repeat(5_000))).toBe(true);
  });

  it("pruneToolHistory keeps assistant tool_calls and tool results in the same protected group", () => {
    const history: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "task" },
      ...Array.from({ length: 80 }, (_, i) => ({ role: "assistant" as const, content: `old-${i}-`.repeat(2_000) })),
      {
        role: "assistant",
        content: "",
        tool_calls: [{
          id: "tc-1",
          type: "function",
          function: { name: "write_file", arguments: JSON.stringify({ path: "x", content: "y".repeat(280_000) }) },
        }],
      },
      { role: "tool", tool_call_id: "tc-1", content: "ok" },
    ];
    pruneToolHistory(history);
    const tcIdx = history.findIndex((m) => m.tool_calls?.some((t) => t.id === "tc-1"));
    expect(tcIdx).toBeGreaterThanOrEqual(0);
    expect(history[tcIdx + 1]?.role).toBe("tool");
    expect(history[tcIdx + 1]?.tool_call_id).toBe("tc-1");
    if (tcIdx < history.length - 40) {
      const args = history[tcIdx]?.tool_calls?.[0]?.function.arguments ?? "";
      expect(() => JSON.parse(args)).not.toThrow();
    }
  });
});
