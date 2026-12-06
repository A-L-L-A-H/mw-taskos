import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";

describe("observatory HTTP hardening, SSE /api/stream & artifacts", () => {
  let root: string;
  let store: BrainStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-obs-routes-"));
    execSync("git init --initial-branch=main", { cwd: root, stdio: "ignore" });
    const planDir = join(root, ".plan", "route-plan");
    await mkdir(join(planDir, "waves"), { recursive: true });
    await writeFile(
      join(planDir, "manifest.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "route-plan",
        title: "Route Plan",
        repo: { org: "org", name: "repo", target_branch: "main" },
        adr_file: ".plan/route-plan/ADR-001.md",
        execution_policy: {
          max_attempts_per_task: 2,
          default_model_tier: "fast",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: { github_fold_mode: "wave", taskos_project: "route-plan", orm_project_code: "route-plan" },
        waves: [{ id: "W0", title: "Wave 0", wave_file: ".plan/route-plan/waves/W0.json", depends_on: [] }],
        documents: [],
      }),
      "utf8"
    );
    await writeFile(
      join(planDir, "waves", "W0.json"),
      JSON.stringify({
        schema_version: "1.0.0",
        plan_id: "route-plan",
        wave_id: "W0",
        title: "Wave 0",
        tasks: [
          {
            urn: "urn:mw:work:org/repo:route-plan:W0/T01",
            code: "T01",
            kind: "task",
            title: "Route task",
            lifecycle: { status: "todo", delivery_stage: "local", model_tier: "fast", attempts: 0 },
            governance: { owner_files: ["src/a.ts"] },
            graph: { depends_on: [] },
            knowledge: { spec_files: [] },
            verification: { commands: [{ cmd: "node -e \"process.exit(0)\"" }], acceptance_criteria: ["ok"] },
            projections: { taskos_code: "T01" },
          },
        ],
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

  it("blocks cross-origin POST, unsupported media type, malformed JSON, invalid planId, and path traversal", async () => {
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0 });
    try {
      const crossOrigin = await fetch(`${srv.url}/api/heartbeat`, {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(crossOrigin.status).toBe(403);

      const badType = await fetch(`${srv.url}/api/heartbeat`, {
        method: "POST",
        headers: { "content-type": "text/plain", "x-taskos-token": srv.observatoryToken },
        body: "{}",
      });
      expect(badType.status).toBe(415);

      const badJson = await fetch(`${srv.url}/api/heartbeat`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: "{bad",
      });
      expect(badJson.status).toBe(400);

      const badPlanId = await fetch(`${srv.url}/api/plans/..%2Fevil/reindex`, {
        method: "POST",
        headers: { "x-taskos-token": srv.observatoryToken },
      });
      expect(badPlanId.status).toBe(400);

      const putNotAllowed = await fetch(`${srv.url}/api/snapshot`, {
        method: "PUT",
        headers: { "x-taskos-token": srv.observatoryToken },
      });
      expect(putNotAllowed.status).toBe(405);

      const traversal = await fetch(`${srv.url}/..%2fpackage.json`);
      expect(traversal.status).toBe(400);
    } finally {
      await srv.close();
    }
  });

  it("streams initial SSE snapshot on /api/stream and serves /api/artifacts", async () => {
    const srv = await startObservatoryServer({ repoRoot: root, store, port: 0 });
    const controller = new AbortController();
    try {
      const artifactsRes = await fetch(`${srv.url}/api/artifacts`);
      expect(artifactsRes.status).toBe(200);

      const syncRes = await fetch(`${srv.url}/api/agents/sync`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: "{}",
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as { ok: boolean; synced: boolean };
      expect(syncJson.ok).toBe(true);

      const streamRes = await fetch(`${srv.url}/api/stream`, { signal: controller.signal });
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
      const reader = streamRes.body!.getReader();
      const firstChunk = await reader.read();
      const text = new TextDecoder().decode(firstChunk.value);
      expect(text).toContain("event: snapshot");
      controller.abort();
    } finally {
      await srv.close();
    }
  });
});
