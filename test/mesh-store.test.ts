import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  announceMeshPresence,
  listMeshPresence,
  postMeshMessage,
  readMeshMessages,
} from "../src/mesh/index.js";
import { executeVerifyCommands } from "../src/runner/scope-gate.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Global Mesh Store & Verifier Enhancements", () => {
  it("announces presence across repos, filters stale sessions, and queries @mentions", async () => {
    const dir = makeTempDir("mw-mesh-test-");
    const dbPath = join(dir, "mesh.sqlite");

    await announceMeshPresence(
      {
        sessionId: "sess-subject",
        agent: "orchestrator",
        runtime: "magpie-llm",
        repoRoot: "/repos/the-subject",
        status: "working",
        activeFiles: ["apps/server/src/swarm/SwarmService.ts"],
        nowIso: "2026-12-03T10:00:00.000Z",
      },
      dbPath,
    );

    await announceMeshPresence(
      {
        sessionId: "sess-stale",
        agent: "old-worker",
        runtime: "cli",
        repoRoot: "/repos/mw-taskos",
        status: "working",
        nowIso: "2026-12-03T08:00:00.000Z",
      },
      dbPath,
    );

    const active = await listMeshPresence({
      meshDbPath: dbPath,
      nowIso: "2026-12-03T10:05:00.000Z",
    });
    expect(active).toHaveLength(1);
    expect(active[0]?.repoName).toBe("the-subject");
    expect(active[0]?.activeFiles).toEqual(["apps/server/src/swarm/SwarmService.ts"]);

    const all = await listMeshPresence({
      meshDbPath: dbPath,
      includeStale: true,
    });
    expect(all).toHaveLength(2);

    const m1 = await postMeshMessage(
      {
        channel: "#mw-taskos",
        fromSession: "sess-subject",
        fromAgent: "orchestrator",
        fromRepo: "the-subject",
        text: "@taskos-ops please enable baseline-delta scope gate",
        nowIso: "2026-12-03T10:01:00.000Z",
      },
      dbPath,
    );
    expect(m1.channel).toBe("mw-taskos");
    expect(m1.mentions).toEqual(["taskos-ops"]);

    await postMeshMessage(
      {
        channel: "global",
        fromSession: "sess-taskos",
        fromAgent: "taskos-ops",
        fromRepo: "mw-taskos",
        text: "@orchestrator [done] shipped",
        nowIso: "2026-12-03T10:02:00.000Z",
      },
      dbPath,
    );

    const forTaskos = await readMeshMessages({
      meshDbPath: dbPath,
      channel: "*",
      mentionsFor: "taskos-ops",
    });
    expect(forTaskos.messages).toHaveLength(1);
    expect(forTaskos.messages[0]?.seq).toBe(m1.seq);
    expect(forTaskos.head).toBe(2);
  });

  it("supports per-command cwd and injects repo/package node_modules/.bin into PATH", async () => {
    const repo = makeTempDir("mw-verify-env-");
    const pkgDir = join(repo, "packages", "demo");
    const binDir = join(repo, "node_modules", ".bin");
    mkdirSync(pkgDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const isWin = process.platform === "win32";
    const binFile = isWin ? join(binDir, "demo-tool.cmd") : join(binDir, "demo-tool");
    writeFileSync(
      binFile,
      isWin ? "@echo off\r\necho TOOL_OK\r\n" : "#!/bin/sh\necho TOOL_OK\n",
      { mode: 0o755 },
    );
    expect(existsSync(binFile)).toBe(true);

    const results = await executeVerifyCommands(
      [
        {
          cmd: isWin
            ? "demo-tool.cmd; (Get-Location).Path"
            : "demo-tool && pwd",
          cwd: "packages/demo",
          expectedExitCode: 0,
        },
      ],
      { cwd: repo },
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.exitCode).toBe(0);
    expect(results[0]?.redactedExcerpt).toContain("TOOL_OK");
    expect(results[0]?.redactedExcerpt.toLowerCase()).toContain("demo");
  });
});
