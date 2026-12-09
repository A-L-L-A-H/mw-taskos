/**
 * End-to-end integration test: real Observatory HTTP server + real CLI + UI bundle.
 *
 * Verifies:
 * - HTTP `/healthz`, `/api/policy`, `/api/snapshot` return real data from the repo.
 * - Served UI (`ui/dist`) renders `<html lang="en">` and ships both EN and ID
 *   catalogues (including migrated strings and runtime action toasts).
 * - A plan scaffolded via the real `dist/cli.js` subprocess is discovered and
 *   served live by the Observatory server.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore } from "../src/brain/storage.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";

const ROOT = resolve(import.meta.dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");
const UI_DIST = join(ROOT, "ui", "dist");

function runCli(root: string, args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

async function seedRepo(root: string): Promise<void> {
  execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
  const planDir = join(root, ".plan", "integ-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "integ-plan",
      title: "Integration Plan",
      repo: { org: "org", name: "repo", target_branch: "main" },
      adr_file: ".plan/integ-plan/ADR-001-integ-plan.md",
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: { github_fold_mode: "wave", taskos_project: "integ-plan", orm_project_code: "integ-plan" },
      waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/integ-plan/waves/W0.json", depends_on: [] }],
      documents: [],
    }),
    "utf8",
  );
  await writeFile(
    join(planDir, "waves", "W0.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: "integ-plan",
      wave_id: "W0",
      title: "Wave 0",
      tasks: [{
        urn: "urn:mw:work:org/repo:integ-plan:W0/T01",
        code: "T01",
        kind: "task",
        title: "Task 1",
        lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
        governance: { owner_files: ["src/a.ts"] },
        graph: { depends_on: [] },
        knowledge: { spec_files: [] },
        verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["passes"] },
        projections: { taskos_code: "T01" },
      }],
    }),
    "utf8",
  );
}

describe("integration: Observatory server + CLI + built i18n UI", () => {
  let root: string;
  let store: Awaited<ReturnType<typeof openBrainStore>>;
  let server: Awaited<ReturnType<typeof startObservatoryServer>>;
  let port: number;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-integ-i18n-"));
    await seedRepo(root);
    const dbPath = join(root, ".plan", ".brain", "taskos.sqlite");
    store = await openBrainStore({ dbPath, mode: "sqlite" });
    initializeBrainSchema(store);
    server = await startObservatoryServer({ repoRoot: root, store, port: 0, uiDistDir: UI_DIST });
    port = server.port;
  });

  afterEach(async () => {
    server.close();
    store.close();
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(root, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
      }
    }
  });

  it("serves /healthz, /api/policy, and /api/snapshot with the seeded plan", async () => {
    const healthRes = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(healthRes.ok).toBe(true);
    const health = (await healthRes.json()) as { ok: boolean; service: string; repoRoot: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe("plan-taskos-observatory");

    const policyRes = await fetch(`http://127.0.0.1:${port}/api/policy`);
    expect(policyRes.ok).toBe(true);
    const policy = (await policyRes.json()) as { ok: boolean; policy: { leaseTtlSec: number } };
    expect(policy.ok).toBe(true);
    expect(policy.policy.leaseTtlSec).toBeGreaterThan(0);

    const snapRes = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
    expect(snapRes.ok).toBe(true);
    const snap = (await snapRes.json()) as { plans: Array<{ planId: string; total: number }> };
    expect(snap.plans.some((p) => p.planId === "integ-plan" && p.total === 1)).toBe(true);
  });

  it("serves index.html and compiled JS asset containing both EN and ID i18n bundles", async () => {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } });
    expect(htmlRes.ok).toBe(true);
    const html = await htmlRes.text();
    expect(html).toMatch(/<html\b[^>]*lang="en"/);

    // Locate the built entry module referenced by index.html and fetch it via HTTP.
    const match = /src="(\/assets\/index-[^"]+\.js)"/.exec(html);
    let jsBody: string;
    if (match) {
      const assetRes = await fetch(`http://127.0.0.1:${port}${match[1]}`);
      expect(assetRes.ok).toBe(true);
      jsBody = await assetRes.text();
    } else {
      const assets = await readdir(join(UI_DIST, "assets"));
      const entry = assets.find((f) => f.startsWith("index-") && f.endsWith(".js"));
      expect(entry).toBeDefined();
      jsBody = await readFile(join(UI_DIST, "assets", entry!), "utf8");
    }

    expect(jsBody).toContain("mw-obs-locale");
    expect(jsBody).toContain("Tersambung");
    expect(jsBody).toContain("Ruang kerja berhasil diganti");
    expect(jsBody).toContain("Workspace switched successfully");
  });

  it("CLI init scaffolds a plan that the server immediately discovers in /api/snapshot", async () => {
    const init = runCli(root, ["init", "cli-plan", "--title", "CLI Plan", "--json"]);
    expect(init.status, init.stderr).toBe(0);
    const plan = JSON.parse(init.stdout) as { ok: boolean; plan_id: string };
    expect(plan.ok).toBe(true);
    expect(plan.plan_id).toBe("cli-plan");

    const snapRes = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
    expect(snapRes.ok).toBe(true);
    const snap = (await snapRes.json()) as { plans: Array<{ planId: string }> };
    expect(snap.plans.some((p) => p.planId === "cli-plan")).toBe(true);
  });
});
