import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { execSync, spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import { scanOsWorkspaces, loadOrScanRegistry, pickDefaultWorkspace } from "../src/server/workspace-registry.js";
import { analyzeWorkspaceWithAi, probeAiProvider } from "../src/server/ai-advisor.js";
import { collectObservatorySnapshot } from "../src/server/discovery.js";

describe("OS workspace registry, Magpie AI advisor & idempotent serve", () => {
  let root: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-intel-"));
    const planDir = join(root, "repo", ".plan", "alpha");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await mkdir(join(planDir, "specs"), { recursive: true });
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "alpha",
        title: "Alpha Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/alpha/ADR-001-alpha.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "alpha", orm_project_code: "alpha" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/alpha/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8"
    );
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "alpha",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:alpha:W0/T01",
            code: "T01",
            kind: "task",
            title: "Ship endpoint",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/api.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
            projections: { taskos_code: "T01" },
          },
        ],
      }),
      "utf8"
    );
    const gitSibling = join(root, "standalone-git");
    await mkdir(gitSibling, { recursive: true });
    execSync("git init --initial-branch=main", { cwd: gitSibling, stdio: "ignore" });
    execSync("git init --initial-branch=main", { cwd: join(root, "repo"), stdio: "ignore" });

    const dbPath = join(root, "repo", ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
  });

  afterEach(async () => {
    store.close();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rm(root, { recursive: true, force: true });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  });

  it("discovers plan-hub & git-repo folders and persists registry ranked by plans", () => {
    const regPath = join(root, "registry.json");
    const reg = loadOrScanRegistry({ registryPath: regPath, roots: [root], forceScan: true });
    expect(reg.entries.length).toBeGreaterThanOrEqual(2);
    expect(reg.entries[0]?.kind).toBe("plan-hub");
    expect(reg.entries[0]?.planIds).toEqual(["alpha"]);
    // pickDefaultWorkspace intentionally prefers the current repo when it has
    // plans, so the expected value depends on whether the test runner's cwd is
    // itself a plan hub. Both outcomes satisfy the documented contract.
    expect([process.cwd(), ...reg.entries.map((entry) => entry.path)]).toContain(
      pickDefaultWorkspace(reg),
    );

    const direct = scanOsWorkspaces({ roots: [root], maxDepth: 2 });
    expect(direct.entries.some((e) => e.name === "standalone-git" && e.kind === "git-repo")).toBe(true);
  });

  it("connects to Magpie-compatible AI endpoint with group/never-stuck & Bearer magpie", async () => {
    let seenAuth = "";
    let seenModel = "";
    const mockAi = createServer(async (req, res) => {
      seenAuth = String(req.headers.authorization ?? "");
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "group/never-stuck" }] }));
        return;
      }
      if (req.url === "/v1/chat/completions") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { model: string };
        seenModel = body.model;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "Ready frontier: T01 (fast)" } }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => mockAi.listen(0, "127.0.0.1", () => r()));
    const addr = mockAi.address() as { port: number };
    const cfg = { baseUrl: `http://127.0.0.1:${addr.port}/v1`, model: "group/never-stuck", apiKey: "magpie" };

    try {
      const status = await probeAiProvider(cfg);
      expect(status.online).toBe(true);
      expect(seenAuth).toBe("Bearer magpie");

      const snap = await collectObservatorySnapshot(store, join(root, "repo"));
      const analysis = await analyzeWorkspaceWithAi(snap, { mode: "dispatch" }, cfg);
      expect(analysis.ok).toBe(true);
      expect(seenModel).toBe("group/never-stuck");
      expect(analysis.answer).toContain("T01");
    } finally {
      await new Promise<void>((r) => mockAi.close(() => r()));
    }
  });

  it("handles /api/registry, /api/registry/select, and idempotent serve when port is already running", async () => {
    const regPath = join(root, "srv-reg.json");
    const srv = await startObservatoryServer({
      repoRoot: join(root, "repo"),
      store,
      port: 0,
      registryPath: regPath,
    });
    try {
      const regRes = await fetch(`${srv.url}/api/registry`);
      expect(regRes.status).toBe(200);
      const regJson = (await regRes.json()) as { activeWorkspace: string; registry: { entries: unknown[] } };
      expect(regJson.registry.entries.length).toBeGreaterThan(0);

      const selRes = await fetch(`${srv.url}/api/registry/select`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: JSON.stringify({ path: join(root, "standalone-git") }),
      });
      expect(selRes.status).toBe(200);

      // Idempotent second `serve --if-not-running` hits /healthz and exits 0 cleanly instead of EADDRINUSE
      const cliPath = join(__dirname, "..", "dist", "cli.js");
      const second = await new Promise<{ status: number; stdout: string }>((resolveChild) => {
        const child = spawn(
          process.execPath,
          [cliPath, "serve", "--port", String(srv.port), "--if-not-running", "--json"],
          { windowsHide: true }
        );
        let stdout = "";
        child.stdout.on("data", (d) => {
          stdout += String(d);
        });
        child.on("close", (code) => resolveChild({ status: code ?? 1, stdout }));
      });
      expect(second.status).toBe(0);
      expect(JSON.parse(second.stdout).alreadyRunning).toBe(true);
    } finally {
      await srv.close();
    }
  });
});
