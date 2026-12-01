import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { callTool } from "../src/mcp/tools.js";

describe("mcp swarm tools & allowWrite enforcement", () => {
  let root: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-mcp-swarm-"));
    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    const planDir = join(root, ".plan", "swarm-plan");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "swarm-plan",
        title: "Swarm Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/swarm-plan/ADR-001.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "swarm-plan", orm_project_code: "swarm-plan" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/swarm-plan/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8"
    );
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "swarm-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [],
      }),
      "utf8"
    );
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    await rm(root, { recursive: true, force: true }).catch(() => {});
  });

  it("blocks swarm mutating tools when allowWrite=false", async () => {
    const res = await callTool("swarm_title", { plan_id: "swarm-plan", title: "Test Swarm" }, { store, repoRoot: root, allowWrite: false });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("--allow-write");
  });

  it("supports swarm_title, swarm_add, swarm_post, swarm_read, swarm_status, and swarm_kill", async () => {
    const ctx = { store, repoRoot: root, allowWrite: true };
    expect((await callTool("swarm_title", { plan_id: "swarm-plan", title: "Audit Swarm" }, ctx)).ok).toBe(true);
    expect((await callTool("swarm_add", { name: "worker-1", role: "worker", runtime: "mcp-host", brief: "Check files" }, ctx)).ok).toBe(true);
    expect((await callTool("swarm_post", { agent: "worker-1", text: "Started check" }, ctx)).ok).toBe(true);

    const readRes = await callTool("swarm_read", {}, ctx);
    expect(readRes.ok).toBe(true);
    if (readRes.ok) {
      const data = readRes.result as { messages: unknown[] };
      expect(data.messages.length).toBeGreaterThan(0);
    }

    const statusRes = await callTool("swarm_status", {}, ctx);
    expect(statusRes.ok).toBe(true);

    expect((await callTool("swarm_kill", { name: "worker-1" }, ctx)).ok).toBe(true);
  });
});
