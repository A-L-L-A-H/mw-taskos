import { describe, it, expect } from "vitest";
import { handleMcpRequest, type McpHttpRequest, type McpHttpResponse } from "../src/mcp/http-server.js";

interface MockResponse extends McpHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function makeReq(body: string, headers: Record<string, string> = {}): McpHttpRequest {
  return {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    url: "/mcp",
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body, "utf8");
    },
  };
}

function makeRes(): MockResponse {
  const captured: MockResponse = {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers) {
      captured.status = status;
      captured.headers = headers;
    },
    end(body) {
      captured.body = body;
    },
  };
  return captured;
}

async function rpc(
  method: string,
  params?: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  await handleMcpRequest(
    makeReq(JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) })),
    res,
    { repoRoot: process.cwd(), allowWrite: false }
  );
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

describe("mcp/http-server: JSON-RPC over HTTP", () => {
  it("reports server info on initialize", async () => {
    const { status, body } = await rpc("initialize");
    expect(status).toBe(200);
    expect(body.result.serverInfo.name).toBe("plan-taskos-mcp");
    expect(body.result.protocolVersion).toBe("2025-03-26");
  });

  it("lists both TaskOS and absorbed Rocksoul tools", async () => {
    const { body } = await rpc("tools/list");
    const names = body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("plan_list");
    expect(names).toContain("plan_dag");
    expect(names).toContain("ecosystem.health");
    expect(names).toContain("nexus.verify_claim");
    expect(names).toContain("corpus.semantic_search");
    expect(names).toContain("web.jina_read");
  });

  it("rejects non-JSON content type", async () => {
    const res = makeRes();
    await handleMcpRequest(
      {
        method: "POST",
        headers: { "content-type": "text/plain" },
        url: "/mcp",
        async *[Symbol.asyncIterator]() {
          // empty body
        },
      },
      res,
      {}
    );
    expect(res.status).toBe(415);
  });

  it("rejects malformed JSON with a 400", async () => {
    const res = makeRes();
    await handleMcpRequest(makeReq("{not json"), res, {});
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error).toBe("INVALID_JSON");
  });

  it("gates write tools behind allowWrite", async () => {
    const { body } = await rpc("tools/call", { name: "plan_claim", arguments: { task_id: "T1" } });
    expect(body.error.message).toContain("--allow-write");
  });

  it("returns a not-found error for an unknown method", async () => {
    const { body } = await rpc("nope/nope");
    expect(body.error.code).toBe(-32601);
  });
});
