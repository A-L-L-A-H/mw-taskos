import { mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  handleDocsContent,
  handleDocsList,
  listRepoDocs,
  readRepoDocContent,
} from "../src/server/observatory-routes-docs.js";
import {
  handleTunnelExpose,
  handleTunnelStatus,
  handleTunnelUnexpose,
} from "../src/server/observatory-routes-tunnel.js";

function createMockRes() {
  let status = 0;
  let body = "";
  const res = {
    writeHead(code: number) {
      status = code;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
      return this;
    },
  } as unknown as ServerResponse;
  return {
    res,
    get status() {
      return status;
    },
    json<T = Record<string, unknown>>(): T {
      return JSON.parse(body) as T;
    },
  };
}

function createJsonReq(payload: unknown): IncomingMessage {
  const stream = Readable.from([JSON.stringify(payload)]);
  return stream as unknown as IncomingMessage;
}

describe("observatory docs & tunnel routes", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      await rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("lists repo docs with TUNNEL_GUIDE.md first and blocks path traversal", () => {
    const repoRoot = resolve(process.cwd());
    const docs = listRepoDocs(repoRoot);
    expect(docs.length).toBeGreaterThan(0);
    expect(docs[0]?.path).toBe("TUNNEL_GUIDE.md");

    const loaded = readRepoDocContent(repoRoot, "TUNNEL_GUIDE.md");
    expect(loaded?.content).toContain("plan-taskos tunnel");

    expect(readRepoDocContent(repoRoot, "../package.json")).toBeNull();
    expect(readRepoDocContent(repoRoot, "/etc/passwd")).toBeNull();

    const listRes = createMockRes();
    handleDocsList(listRes.res, repoRoot);
    expect(listRes.status).toBe(200);
    expect(listRes.json<{ ok: boolean; docs: unknown[] }>().ok).toBe(true);

    const badRes = createMockRes();
    handleDocsContent(badRes.res, new URL("http://127.0.0.1/api/docs/content?path=../package.json"), repoRoot);
    expect(badRes.status).toBe(404);
  });

  it("exposes, lists, and unexposes tunnel routes via Observatory handlers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "taskos-obs-tunnel-"));
    tempDirs.push(dir);
    const cfgPath = join(dir, "tunnel-routes.json");

    // Expose custom domain
    const expRes = createMockRes();
    await handleTunnelExpose(createJsonReq({ port: 8000, domain: "webku-rz" }), expRes.res, cfgPath);
    expect(expRes.status).toBe(200);
    const expData = expRes.json<{ ok: boolean; label: string; urls: string[] }>();
    expect(expData.ok).toBe(true);
    expect(expData.label).toBe("webku-rz");
    expect(expData.urls).toContain("https://webku-rz.a-l-l-a-h.com");
    expect(expData.urls).toContain("https://8000-rz.a-l-l-a-h.com");

    // Expose random domain on same port
    const randRes = createMockRes();
    await handleTunnelExpose(createJsonReq({ port: 8000 }), randRes.res, cfgPath);
    expect(randRes.status).toBe(200);
    const randData = randRes.json<{ ok: boolean; label: string }>();
    expect(randData.label).toMatch(/^[a-z0-9]{6}-rz$/);

    // Blocked port rejected
    const blkRes = createMockRes();
    await handleTunnelExpose(createJsonReq({ port: 4550 }), blkRes.res, cfgPath);
    expect(blkRes.status).toBe(400);

    // Status lists both routes
    const stRes = createMockRes();
    await handleTunnelStatus(stRes.res, cfgPath);
    expect(stRes.status).toBe(200);
    const stData = stRes.json<{ ok: boolean; routes: Array<{ label: string; port: number }> }>();
    expect(stData.routes.length).toBe(2);

    // Unexpose by port removes both
    const unRes = createMockRes();
    await handleTunnelUnexpose(createJsonReq({ target: 8000 }), unRes.res, cfgPath);
    expect(unRes.status).toBe(200);
    expect(unRes.json<{ ok: boolean; removed: string[] }>().removed.length).toBe(2);
  });
});
