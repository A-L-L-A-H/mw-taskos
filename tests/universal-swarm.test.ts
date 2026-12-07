import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { completeMicroTask } from "../src/runner/proof-runner.js";
import { claimTaskLease } from "../src/runner/lease-manager.js";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  readSwarmBoard,
  switchSwarmModel,
  upsertSwarmThread,
  waitSwarmBoard,
} from "../src/swarm/swarm-engine.js";
import { detectAgentEcosystem } from "../src/swarm/agent-ecosystem.js";
import { callTool } from "../src/mcp/tools.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";

function git(cwd: string, cmd: string): void {
  execSync(`git ${cmd}`, { cwd, stdio: "ignore" });
}

describe("universal swarm engine, sibling scope exemption, MCP swarm tools & xkiro ecosystem coverage", () => {
  let root: string;
  let dbRoot: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "taskos-swarm-"));
    git(root, "init --initial-branch=main");
    git(root, "config user.name 'Swarm Test'");
    git(root, "config user.email 'swarm@test.local'");

    const planDir = join(root, ".plan", "swarm-plan");
    mkdirSync(join(planDir, "waves"), { recursive: true });
    mkdirSync(join(planDir, "specs"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });

    writeFileSync(join(root, ".gitignore"), ".plan/.brain/\n.plan/*/.leases.local.json\n.plan/.swarm/\n", "utf8");
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "src", "b.ts"), "export const b = 1;\n", "utf8");

    writeFileSync(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "swarm-plan",
        title: "Swarm Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/swarm-plan/ADR-001-swarm-plan.md",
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

    writeFileSync(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "swarm-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:swarm-plan:W0/T01",
            code: "T01",
            kind: "task",
            title: "Task One",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
            projections: { taskos_code: "T01" },
          },
          {
            urn: "urn:mw:work:org/repo:swarm-plan:W0/T02",
            code: "T02",
            kind: "task",
            title: "Task Two",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "standard", attempts: 0 },
            governance: { owner_files: ["src/b.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
            projections: { taskos_code: "T02" },
          },
        ],
      }),
      "utf8"
    );

    git(root, "add -A");
    git(root, "commit -m \"seed\"");

    dbRoot = "";
    store = await openBrainStore({ dbPath: join(root, ".plan", ".brain", "taskos.sqlite"), mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    await new Promise((resolve) => setTimeout(resolve, 250));
    rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
    if (dbRoot) rmSync(dbRoot, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  });

  it(
    "runs full universal swarm lifecycle with pluggable runtime, " +
      "overview sync, wait, stall monitor & kill",
    async () => {
    const sess = await initOrTitleSwarm(store, root, { title: "Cross-Agent Swarm", planId: "swarm-plan" });
    expect(sess.title).toBe("Cross-Agent Swarm");

    const added = await addSwarmWorker(store, root, {
      name: "worker-1",
      planId: "swarm-plan",
      taskCode: "T01",
      runtime: "universal-ai",
      spawn: false,
    });
    expect(added.member.runtime).toBe("universal-ai");
    expect(added.briefSeq).toBeGreaterThan(0);

    upsertSwarmThread(store, root, { id: "t-core", title: "Core Tasks", goal: "Ship T01", members: ["worker-1"] });
    const overview = JSON.parse(readFileSync(join(root, ".plan", ".swarm", "plan.json"), "utf8")) as {
      goal: { title: string };
      threads: Array<{ id: string }>;
    };
    expect(overview.goal.title).toBe("Cross-Agent Swarm");
    expect(overview.threads[0]?.id).toBe("t-core");

    const waitPromise = waitSwarmBoard(store, { agent: "worker-1", since: added.briefSeq, timeoutSec: 5, pollMs: 40 });
    setTimeout(() => {
      postSwarmMessage(store, root, { agent: "coordinator", text: "@worker-1 [done] proceed" });
    }, 80);

    const woken = await waitPromise;
    expect(woken.woken).toBe(true);
    expect(woken.messages[0]?.kind).toBe("done");

    const switched = switchSwarmModel(store, root, { name: "worker-1", model: "tier:deep", reason: "quota" });
    expect(switched.model).toBe("tier:deep");

    const read = readSwarmBoard(store, { since: 0, readerAgent: "worker-1" });
    expect(read.messages.length).toBeGreaterThanOrEqual(2);

    const mon = monitorSwarmStalls(store, root, { stallMinutes: 15 });
    expect(mon.stalled.length).toBe(0);

    const killed = await killSwarmMember(store, root, { name: "worker-1" });
    expect(killed.killed).toBe(true);
    expect(getSwarmSnapshot(store).members.find((m) => m.name === "worker-1")?.state).toBe("killed");
  });

  it("exempts concurrent sibling task files in shared worktree while rejecting unowned files", async () => {
    await claimTaskLease(store, {
      taskUrn: "urn:mw:work:org/repo:swarm-plan:W0/T01",
      agentRuntime: "xkiro",
      sessionId: "sess-a",
      repoRoot: root,
      baselineDirtyFiles: [],
    });
    await claimTaskLease(store, {
      taskUrn: "urn:mw:work:org/repo:swarm-plan:W0/T02",
      agentRuntime: "codex",
      sessionId: "sess-b",
      repoRoot: root,
      baselineDirtyFiles: [],
    });

    // Both sibling A and sibling B modify their respective owned files in same git working tree.
    writeFileSync(join(root, "src", "a.ts"), "export const a = 42;\n", "utf8");
    writeFileSync(join(root, "src", "b.ts"), "export const b = 99;\n", "utf8");

    const t01Complete = await completeMicroTask(store, root, "swarm-plan", "T01", {
      sessionId: "sess-a",
      agentRuntime: "xkiro",
      requireCleanScope: true,
    });
    expect(t01Complete.ok).toBe(true);

    // Unowned file still triggers fail-closed SCOPE_VIOLATION on T02.
    writeFileSync(join(root, "src", "intruder.ts"), "export const x = 0;\n", "utf8");
    const t02Fail = await completeMicroTask(store, root, "swarm-plan", "T02", {
      sessionId: "sess-b",
      agentRuntime: "codex",
      requireCleanScope: true,
    });
    expect(t02Fail.ok).toBe(false);
    expect(t02Fail.error).toBe("SCOPE_VIOLATION");
  });

  it("exposes MCP swarm tools and Observatory /api/swarm endpoints plus dynamic ecosystem coverage", async () => {
    const readOnlyAdd = await callTool("swarm_add", { name: "w1" }, { store, repoRoot: root, allowWrite: false });
    expect(readOnlyAdd.ok).toBe(false);

    const writeTitle = await callTool(
      "swarm_title",
      { title: "MCP Swarm", plan_id: "swarm-plan" },
      { store, repoRoot: root, allowWrite: true }
    );
    expect(writeTitle.ok).toBe(true);

    const eco = detectAgentEcosystem([]);
    expect(eco.some((e) => e.id === "agents-std")).toBe(true);
    expect(eco.some((e) => e.id === "kiro")).toBe(true);
    expect(eco.some((e) => e.id === "claude")).toBe(true);
    expect(eco.some((e) => e.id === "codex")).toBe(true);

    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0 });
    try {
      const addRes = await fetch(`${srv.url}/api/swarm/add`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: JSON.stringify({ name: "obs-worker", planId: "swarm-plan", taskCode: "T01", runtime: "mcp-host" }),
      });
      expect(addRes.status).toBe(200);
      const snap = (await (await fetch(`${srv.url}/api/swarm`)).json()) as { members: Array<{ name: string }> };
      expect(snap.members.some((m) => m.name === "obs-worker")).toBe(true);
    } finally {
      await srv.close();
    }
  });
});
