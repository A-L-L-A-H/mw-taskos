import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  dispatchMeshPush,
  listMeshPushTargets,
  registerMeshPushTarget,
  unregisterMeshPushTarget,
} from "../src/mesh/push-dispatcher.js";

const tempDirs: string[] = [];

function makeMeshDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "mw-mesh-push-"));
  tempDirs.push(dir);
  return join(dir, "mesh.sqlite");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Layer 2 Mesh Push Dispatcher", () => {
  it("enforces loopback URLs by default and supports registration/listing/removal", async () => {
    const db = makeMeshDb();
    await expect(
      registerMeshPushTarget(
        { agent: "coordinator", kind: "webhook", endpoint: "https://evil.example/hook" },
        db,
      ),
    ).rejects.toThrow("PUSH_TARGET_NON_LOOPBACK");

    const reg = await registerMeshPushTarget(
      {
        targetId: "t1",
        agent: "coordinator",
        kind: "webhook",
        endpoint: "http://127.0.0.1:4999/wakeup",
        events: ["mention", "job_done"],
      },
      db,
    );
    expect(reg.targetId).toBe("t1");
    expect((await listMeshPushTargets({ meshDbPath: db })).length).toBe(1);

    const removed = await unregisterMeshPushTarget("t1", db);
    expect(removed).toEqual({ ok: true, targetId: "t1", removed: true });
    expect((await listMeshPushTargets({ meshDbPath: db })).length).toBe(0);
  });

  it("dispatches loopback webhook and antigravity-conversation payloads without throwing", async () => {
    const db = makeMeshDb();
    await registerMeshPushTarget(
      {
        targetId: "wh-1",
        agent: "builder",
        kind: "webhook",
        endpoint: "http://127.0.0.1:4800/hook",
        events: ["mention"],
      },
      db,
    );
    await registerMeshPushTarget(
      {
        targetId: "ag-1",
        agent: "*",
        kind: "antigravity-conversation",
        endpoint: "http://127.0.0.1:43123",
        headers: { "x-codeium-csrf-token": "tok-123" },
        events: ["job_done"],
      },
      db,
    );

    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), headers, body: String(init?.body ?? "") });
      return new Response("{}", { status: 200 });
    };

    const resMention = await dispatchMeshPush(
      { kind: "mention", targets: ["builder"], payload: { seq: 1, text: "@builder check" } },
      { meshDbPath: db, fetchImpl: mockFetch },
    );
    expect(resMention).toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4800/hook");

    const resJob = await dispatchMeshPush(
      { kind: "job_done", payload: { job_id: "job-1", status: "done" } },
      { meshDbPath: db, fetchImpl: mockFetch },
    );
    expect(resJob).toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(calls[1]?.url).toBe("http://127.0.0.1:43123/product.v1.ConversationService/CreateConversation");
    expect((calls[1]?.headers as Record<string, string>)["x-codeium-csrf-token"]).toBe("tok-123");
  });
});
