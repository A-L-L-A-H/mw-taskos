/**
 * Regression: stdio MCP tools/list must match the published skill/mcp-manifest.json.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listStdioMcpTools } from "../src/mcp/stdio-server.js";
import { MCP_TOOLS } from "../src/mcp/tools.js";

const ROOT = join(import.meta.dirname, "..");

interface ManifestTool {
  name: string;
  description?: string;
  requiresAllowWrite?: boolean;
}

interface McpManifest {
  tools: {
    read: ManifestTool[];
    write: ManifestTool[];
  };
}

describe("mcp manifest parity", () => {
  it("lists every registered stdio tool in the published manifest", () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "skill", "mcp-manifest.json"), "utf8"),
    ) as McpManifest;

    const expected = listStdioMcpTools(true).map((tool) => tool.name);
    const manifestNames = [...manifest.tools.read, ...manifest.tools.write].map((tool) => tool.name);

    expect(new Set(manifestNames).size).toBe(manifestNames.length);
    expect([...new Set(expected)].sort()).toEqual([...manifestNames].sort());
  });

  it("classifies core write-gated tools under write with requiresAllowWrite=true", () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "skill", "mcp-manifest.json"), "utf8"),
    ) as McpManifest;

    const readNames = new Set(manifest.tools.read.map((tool) => tool.name));
    const writeByName = new Map(manifest.tools.write.map((tool) => [tool.name, tool]));

    for (const tool of MCP_TOOLS) {
      if (tool.requiresWrite) {
        expect(writeByName.get(tool.name)?.requiresAllowWrite).toBe(true);
        expect(readNames.has(tool.name)).toBe(false);
      } else {
        expect(readNames.has(tool.name)).toBe(true);
      }
    }
  });
});
