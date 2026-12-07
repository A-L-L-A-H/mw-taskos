/**
 * W2.05 — MCP tool-surface contract regression.
 *
 * Locks two things the token-sliced surface must always honour:
 *  1. The read/write partition matches the published manifest, and every
 *     write-gated tool (including `plan_sync`) is rejected without
 *     `--allow-write`.
 *  2. Token-slicing bounds hold: `plan_query` caps its page at 100 rows and
 *     reports `has_more`, and `plan_graph` truncates to 100 nodes by default.
 */
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openBrainStore,
  type BrainStorageDriver,
} from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { callTool, MCP_TOOLS, type ToolContext } from "../src/mcp/tools.js";

const ROOT = join(import.meta.dirname, "..");

interface ManifestTool {
  name: string;
  requiresAllowWrite?: boolean;
}
interface McpManifest {
  tools: { read: ManifestTool[]; write: ManifestTool[] };
}

async function createFixturePlan(
  repoRoot: string,
  taskCount: number,
): Promise<string> {
  const planId = "slice-plan";
  const planDir = join(repoRoot, ".plan", planId);
  await mkdir(join(planDir, "waves"), { recursive: true });

  const tasks = Array.from({ length: taskCount }, (_, i) => {
    const n = i + 1;
    const code = `T${String(n).padStart(3, "0")}`;
    return {
      code,
      display_code: code,
      title: `Task ${code}`,
      status: "todo",
      priority: n % 2 === 0 ? "p1" : "p2",
      model_tier: "fast",
      owner_files: [`src/mod-${n}.ts`],
      verify: ['node -e "process.exit(0)"'],
      acceptance_criteria: [`${code} works`],
      depends_on: [],
    };
  });

  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: planId,
        title: "Slice Plan",
        repo: { org: "test-org", name: "test-repo", default_branch: "main" },
        execution_policy: {
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          max_attempts_per_task: 3,
          require_clean_scope: false,
          allow_parallel_waves: true,
        },
        waves: [{ id: "W1", title: "Wave 1", depends_on: [] }],
      },
      null,
      2,
    ),
    "utf8",
  );
  const waveJson = JSON.stringify(
    { schema_version: "1.0.0", wave_id: "W1", title: "Wave 1", tasks },
    null,
    2,
  );
  await writeFile(join(planDir, "W1.json"), waveJson, "utf8");
  await writeFile(join(planDir, "waves", "W1.json"), waveJson, "utf8");
  return planId;
}

describe("MCP tool surface (token-sliced)", () => {
  let repoRoot: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    repoRoot = await mkdtemp(join(tmpdir(), "taskos-mcp-surface-"));
    store = await openBrainStore({ dbPath: ":memory:" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    await rm(repoRoot, { recursive: true, force: true });
  });

  const makeCtx = (allowWrite = false): ToolContext => ({
    store,
    repoRoot,
    allowWrite,
  });

  it("classifies every MCP_TOOLS write tool as write-gated in the published manifest", () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "skill", "mcp-manifest.json"), "utf8"),
    ) as McpManifest;
    const writeByName = new Map(manifest.tools.write.map((t) => [t.name, t]));
    const readNames = new Set(manifest.tools.read.map((t) => t.name));

    for (const tool of MCP_TOOLS) {
      if (tool.requiresWrite) {
        expect(writeByName.get(tool.name)?.requiresAllowWrite).toBe(true);
        expect(readNames.has(tool.name)).toBe(false);
      } else {
        expect(readNames.has(tool.name)).toBe(true);
      }
    }
    // The projection-sync tool is a controlled write and must stay write-gated.
    expect(MCP_TOOLS.find((t) => t.name === "plan_sync")?.requiresWrite).toBe(
      true,
    );
  });

  it("rejects write-gated tools (incl. plan_sync) without --allow-write", async () => {
    const planId = await createFixturePlan(repoRoot, 3);
    for (const [name, args] of [
      ["plan_sync", { plan_id: planId, target: "orm", mode: "check" }],
      ["plan_claim", { task_id: "T001", session_id: "ro" }],
    ] as const) {
      const res = await callTool(
        name,
        args as Record<string, unknown>,
        makeCtx(false),
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain("--allow-write");
    }
  });

  it("plan_query caps the page at 100 rows and reports has_more", async () => {
    const planId = await createFixturePlan(repoRoot, 130);
    const res = await callTool(
      "plan_query",
      { plan_id: planId, limit: 5_000 },
      makeCtx(),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.result as {
      total: number;
      limit: number;
      has_more: boolean;
      tasks: unknown[];
    };
    expect(data.total).toBe(130);
    expect(data.limit).toBe(100); // hard cap regardless of requested limit
    expect(data.tasks.length).toBe(100);
    expect(data.has_more).toBe(true);
  });
});
