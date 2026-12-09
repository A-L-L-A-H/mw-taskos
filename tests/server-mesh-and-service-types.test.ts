/**
 * Integration tests for Global Mesh HTTP routes + unit tests for service-manager-types.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import {
  defaultTaskosHomeDir,
  isCompiledBinaryImpl,
  resolveServiceSpecImpl,
} from "../src/server/service-manager-types.js";

describe("server/observatory-routes-mesh integration", () => {
  let root: string;
  let homeDir: string;
  let store: BrainStorageDriver;
  let prevHome: string | undefined;
  let prevUserProfile: string | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-mesh-route-repo-"));
    homeDir = await mkdtemp(join(tmpdir(), "taskos-mesh-route-home-"));
    prevHome = process.env.HOME;
    prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;

    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    process.env.HOME = prevHome;
    process.env.USERPROFILE = prevUserProfile;
    store.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
    await rm(homeDir, { recursive: true, force: true }).catch(() => {});
  });

  it("handles full mesh announce, post, push-target registration, and validation", async () => {
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0 });
    const headers = {
      "content-type": "application/json",
      "x-taskos-token": srv.observatoryToken,
    };

    try {
      // Missing required fields return explicit 400 error codes.
      const missingAgent = await fetch(`${srv.url}/api/mesh/announce`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      expect(missingAgent.status).toBe(400);
      expect(((await missingAgent.json()) as { error: string }).error).toBe("AGENT_REQUIRED");

      const missingText = await fetch(`${srv.url}/api/mesh/post`, {
        method: "POST",
        headers,
        body: JSON.stringify({ fromAgent: "tester" }),
      });
      expect(missingText.status).toBe(400);
      expect(((await missingText.json()) as { error: string }).error).toBe("TEXT_REQUIRED");

      // Valid announce & message broadcast round-trip through GET /api/mesh.
      const announce = await fetch(`${srv.url}/api/mesh/announce`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          agent: "auditor",
          sessionId: "sess-audit-1",
          branch: "dev",
          activeFiles: ["src/core/urn.ts"],
        }),
      });
      expect(announce.status).toBe(200);

      const post = await fetch(`${srv.url}/api/mesh/post`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          fromAgent: "auditor",
          channel: "global",
          text: "Coverage check complete",
        }),
      });
      expect(post.status).toBe(200);

      const meshSnap = await fetch(`${srv.url}/api/mesh?channel=global&since=0&limit=10`);
      expect(meshSnap.status).toBe(200);
      const snapBody = (await meshSnap.json()) as {
        ok: boolean;
        presence: Array<{ agent: string }>;
        messages: Array<{ text: string }>;
      };
      expect(snapBody.ok).toBe(true);
      expect(snapBody.presence.some((p) => p.agent === "auditor")).toBe(true);
      expect(snapBody.messages.some((m) => m.text === "Coverage check complete")).toBe(true);

      // Push target registration blocks non-loopback endpoints unless allowRemote=true.
      const nonLoopback = await fetch(`${srv.url}/api/mesh/push-register`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          agent: "auditor",
          endpoint: "https://remote.example/hook",
        }),
      });
      expect(nonLoopback.status).toBe(403);

      const regMissingAgent = await fetch(`${srv.url}/api/mesh/push-register`, {
        method: "POST",
        headers,
        body: JSON.stringify({ endpoint: "http://127.0.0.1:9999/hook" }),
      });
      expect(regMissingAgent.status).toBe(400);

      const regMissingEndpoint = await fetch(`${srv.url}/api/mesh/push-register`, {
        method: "POST",
        headers,
        body: JSON.stringify({ agent: "auditor" }),
      });
      expect(regMissingEndpoint.status).toBe(400);

      const regOk = await fetch(`${srv.url}/api/mesh/push-register`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          targetId: "tgt-1",
          agent: "auditor",
          endpoint: "http://127.0.0.1:9999/hook",
          events: ["mention", "job_done"],
          headers: { "x-custom": "1" },
        }),
      });
      expect(regOk.status).toBe(200);

      const targets = (await (await fetch(`${srv.url}/api/mesh/push-targets?agent=auditor`)).json()) as {
        ok: boolean;
        count: number;
      };
      expect(targets.ok).toBe(true);
      expect(targets.count).toBe(1);

      const badUnreg = await fetch(`${srv.url}/api/mesh/push-unregister`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      expect(badUnreg.status).toBe(400);

      const unregOk = await fetch(`${srv.url}/api/mesh/push-unregister`, {
        method: "POST",
        headers,
        body: JSON.stringify({ targetId: "tgt-1" }),
      });
      expect(unregOk.status).toBe(200);
    } finally {
      await srv.close();
    }
  });
});

describe("server/service-manager-types", () => {
  it("detects runtime binary vs node/bun host and resolves service spec", () => {
    expect(isCompiledBinaryImpl("/usr/bin/node")).toBe(false);
    expect(isCompiledBinaryImpl("C:\\Program Files\\nodejs\\node.exe")).toBe(false);
    expect(isCompiledBinaryImpl("/home/u/.bun/bin/bun")).toBe(false);
    expect(isCompiledBinaryImpl("/usr/local/bin/plan-taskos")).toBe(true);

    expect(defaultTaskosHomeDir()).toMatch(/\.plan-taskos$/);

    const override = resolveServiceSpecImpl({ host: "localhost", port: 5000, binOverride: "/opt/taskos" });
    expect(override).toEqual({
      host: "localhost",
      port: 5000,
      executable: "/opt/taskos",
      prefixArgs: [],
      repoRoot: undefined,
    });

    const cliMode = resolveServiceSpecImpl({ cliEntryPath: "dist/cli.js", repoRoot: "/repo" });
    expect(cliMode.executable).toBe(process.execPath);
    expect(cliMode.prefixArgs.length).toBe(1);
    expect(cliMode.repoRoot).toBe("/repo");
  });
});
