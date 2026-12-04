import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_AGENT_ADAPTERS } from "../src/swarm/builtin-adapters.js";
import { mergeJsonMcpServer, mergeTomlMcpServer } from "../src/swarm/sync-manager.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mw-sync-mcp-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("MCP config sync for JSON and TOML coding agents", () => {
  it("registers mcpConfigRelPath for gemini, claude, codex, and cursor", () => {
    const map = new Map(BUILTIN_AGENT_ADAPTERS.map((a) => [a.id, a.mcpConfigRelPath]));
    expect(map.get("gemini")).toBe(".gemini/config/mcp_config.json");
    expect(map.get("claude")).toBe(".claude.json");
    expect(map.get("codex")).toBe(".codex/config.toml");
    expect(map.get("cursor")).toBe(".cursor/mcp.json");
  });

  it("preserves existing mcpServers, adds stdio type for .claude.json, and upgrades stale entries idempotently", () => {
    const dir = makeTempDir();
    const claudePath = join(dir, ".claude.json");
    writeFileSync(
      claudePath,
      JSON.stringify(
        {
          numStartups: 3,
          mcpServers: {
            magpie: { type: "http", url: "http://127.0.0.1:3425/mcp/magpie/hub/claude" },
            "plan-taskos": { command: "old-node", args: ["mcp"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const spec = {
      command: "C:\\Users\\test\\.local\\bin\\plan-taskos.exe",
      args: ["mcp", "--allow-write"],
    };

    expect(mergeJsonMcpServer(claudePath, spec)).toBe(true);
    expect(mergeJsonMcpServer(claudePath, spec)).toBe(false);

    const parsed = JSON.parse(readFileSync(claudePath, "utf8")) as {
      numStartups: number;
      mcpServers: Record<string, { type?: string; url?: string; command?: string; args?: string[] }>;
    };
    expect(parsed.numStartups).toBe(3);
    expect(parsed.mcpServers.magpie?.url).toBe("http://127.0.0.1:3425/mcp/magpie/hub/claude");
    expect(parsed.mcpServers["plan-taskos"]).toEqual({
      type: "stdio",
      command: spec.command,
      args: ["mcp", "--allow-write"],
    });
  });

  it("appends and updates [mcp_servers.plan-taskos] in TOML while preserving existing sections", () => {
    const dir = makeTempDir();
    const codexPath = join(dir, "config.toml");
    writeFileSync(
      codexPath,
      [
        "[model_providers.magpie]",
        'base_url = "http://127.0.0.1:3425/v1"',
        "",
        "[mcp_servers.magpie]",
        'url = "http://127.0.0.1:3425/mcp/magpie/hub/codex"',
        "",
      ].join("\n"),
      "utf8"
    );

    const spec1 = {
      command: "C:\\Users\\test\\.local\\bin\\plan-taskos.exe",
      args: ["mcp", "--allow-write"],
    };
    expect(mergeTomlMcpServer(codexPath, spec1)).toBe(true);
    expect(mergeTomlMcpServer(codexPath, spec1)).toBe(false);

    const afterFirst = readFileSync(codexPath, "utf8");
    expect(afterFirst).toContain("[mcp_servers.magpie]");
    expect(afterFirst).toContain("[mcp_servers.plan-taskos]");
    expect(afterFirst).toContain('command = "C:\\\\Users\\\\test\\\\.local\\\\bin\\\\plan-taskos.exe"');

    writeFileSync(codexPath, `${afterFirst}\n[other]\nvalue = "preserve"\n`, "utf8");

    const spec2 = {
      command: "C:\\Users\\test\\.local\\bin\\plan-taskos.exe",
      args: ["mcp", "--allow-write", "--repo", "Z:\\repo"],
    };
    expect(mergeTomlMcpServer(codexPath, spec2)).toBe(true);
    const afterUpdate = readFileSync(codexPath, "utf8");
    expect(afterUpdate.match(/\[mcp_servers\.plan-taskos\]/g)?.length).toBe(1);
    expect(afterUpdate).toContain('args = ["mcp", "--allow-write", "--repo", "Z:\\\\repo"]');
    expect(afterUpdate).toContain('[other]\nvalue = "preserve"');
  });
});
