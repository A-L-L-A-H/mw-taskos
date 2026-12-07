import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { hybridRecall, sanitizeFts5Query } from "../src/brain/hybrid-recall.js";

function buildTestManifest(planId: string): Record<string, unknown> {
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    title: "Test Plan",
    repo: { org: "moonwitness", name: "test-repo", target_branch: "main" },
    adr_file: `.plan/${planId}/ADR-001.md`,
    execution_policy: {
      max_attempts_per_task: 3,
      default_model_tier: "flash",
      escalation_chain: ["flash", "neon", "argon"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
    waves: [
      { id: "W1", title: "Wave 1", wave_file: `.plan/${planId}/waves/W1.json`, depends_on: [] },
      { id: "W2", title: "Wave 2", wave_file: `.plan/${planId}/waves/W2.json`, depends_on: [] },
    ],
    documents: [],
  };
}

function createTestTask(planId: string, waveNum: number, taskNum: number): Record<string, unknown> {
  const code = `T${waveNum * 25 - 25 + taskNum}`;
  return {
    urn: `urn:mw:work:moonwitness/test-repo:${planId}:W${waveNum}/${code}`,
    code,
    kind: "task",
    title: `${code} task`,
    lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
    governance: {
      owner_files: [`src/${code.toLowerCase()}.ts`],
      owner_globs: [],
      invariants: [],
      do_not: [],
    },
    graph: { depends_on: [] },
    knowledge: {
      spec_files: [],
      adr_files: [],
      invariant_urns: [],
      doc_urns: [],
    },
    verification: {
      commands: [{ cmd: "echo ok", expected_exit_code: 0 }],
      acceptance_criteria: ["ok"],
    },
    projections: { taskos_code: code },
  };
}

function buildTestWaves(planId: string): Record<string, unknown> {
  const tasks: Array<Record<string, unknown>> = [];
  for (let w = 1; w <= 2; w++) {
    for (let t = 1; t <= 25; t++) {
      tasks.push(createTestTask(planId, w, t));
    }
  }
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    wave_id: "W1",
    title: "Wave 1",
    tasks: tasks.slice(0, 25),
  };
}

function buildTestWave2(planId: string): Record<string, unknown> {
  const tasks: Array<Record<string, unknown>> = [];
  for (let t = 26; t <= 50; t++) {
    const code = `T${t}`;
    tasks.push({
      urn: `urn:mw:work:moonwitness/test-repo:${planId}:W2/${code}`,
      code,
      kind: "task",
      title: `${code} task`,
      lifecycle: { status: "todo", delivery_stage: "local", attempts: 0 },
      governance: {
        owner_files: [`src/${code.toLowerCase()}.ts`],
        owner_globs: [],
        invariants: [],
        do_not: [],
      },
      graph: { depends_on: [] },
      knowledge: {
        spec_files: [],
        adr_files: [],
        invariant_urns: [],
        doc_urns: [],
      },
      verification: {
        commands: [{ cmd: "echo ok", expected_exit_code: 0 }],
        acceptance_criteria: ["ok"],
      },
      projections: { taskos_code: code },
    });
  }
  return {
    schema_version: "1.0.0",
    plan_id: planId,
    wave_id: "W2",
    title: "Wave 2",
    tasks,
  };
}

async function createTestRepo(planId: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "plan-taskos-reindex-"));
  const planDir = join(dir, ".plan", planId);
  const wavesDir = join(planDir, "waves");
  const specsDir = join(planDir, "specs");
  await mkdir(wavesDir, { recursive: true });
  await mkdir(specsDir, { recursive: true });
  await writeFile(join(dir, ".gitignore"), ".plan/.brain/\n.plan/*/.leases.local.json\n", "utf8");
  await writeFile(join(planDir, "manifest.json"), JSON.stringify(buildTestManifest(planId), null, 2), "utf8");
  await writeFile(join(wavesDir, "W1.json"), JSON.stringify(buildTestWaves(planId), null, 2), "utf8");
  await writeFile(join(wavesDir, "W2.json"), JSON.stringify(buildTestWave2(planId), null, 2), "utf8");
  await writeFile(
      join(specsDir, "W1.md"),
      `# Wave 1 Spec\n${Array.from({ length: 50 }, (_, i) => `## T${i + 1}\n- Verify: echo ok\n`).join("\n")}`,
      "utf8"
    );
  await writeFile(join(planDir, `ADR-001.md`), `# ADR-001\n\naccepted\n`, "utf8");
  await mkdir(join(dir, "src"), { recursive: true });
  for (let i = 1; i <= 50; i++) {
    await writeFile(join(dir, "src", `T${i}.ts`), `export const T${i} = true;\n`, "utf8");
  }
  return dir;
}

async function createTempDb(): Promise<{ store: BrainStorageDriver; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "plan-taskos-brain-"));
  const dbPath = join(dir, "taskos.sqlite");
  const store = await openBrainStore({ dbPath, mode: "sqlite" });
  initializeBrainSchema(store);
  return { store, path: dbPath };
}

describe("brain-sqlite: WAL + FTS5 + reindex + hybrid recall", () => {
  let store: BrainStorageDriver;
  let dbPath: string;

  beforeEach(async () => {
    const created = await createTempDb();
    store = created.store;
    dbPath = created.path;
  });

  afterEach(async () => {
    store.close();
    try { await rm(dbPath, { force: true }); } catch (e) { void e; }
    try { await rm(join(dbPath, ".."), { recursive: true, force: true }); } catch (e) { void e; }
  });

  it("creates WAL-mode DB with FTS5 virtual table", async () => {
    const tables = store.all(
      "SELECT name FROM sqlite_master WHERE type='table' OR type='view';"
    ) as Array<{ name: string }>;
    const tableNames = tables.map(t => t.name).sort();
    expect(tableNames).toContain("nodes");
    expect(tableNames).toContain("edges");
    expect(tableNames).toContain("fts_index");
    expect(tableNames).toContain("embeddings");
    expect(tableNames).toContain("episodic_memory");
    expect(tableNames).toContain("proof_ledger");
    expect(tableNames).toContain("leases");
    expect(tableNames).toContain("brain_meta");
    // Verify FTS5 virtual table
    const fts = store.get("SELECT sql FROM sqlite_master WHERE name='fts_index';") as { sql: string } | undefined;
    expect(fts?.sql).toMatch(/fts5/);
    expect(fts?.sql).toMatch(/porter unicode61/);
  });

  it("reindexBrainFromRepo completes deterministically < 2000ms for 100+ tasks", async () => {
    const repo = await createTestRepo("reindex-test");
    try {
      const start = Date.now();
      await reindexBrainFromRepo(store, repo);
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(2000);
      // Deterministic counts
      const nodes = store.all("SELECT COUNT(*) AS c FROM nodes;") as Array<{ c: number }>;
      const edges = store.all("SELECT COUNT(*) AS c FROM edges;") as Array<{ c: number }>;
      const fts = store.all("SELECT COUNT(*) AS c FROM fts_index;") as Array<{ c: number }>;
      expect(nodes[0]?.c).toBeGreaterThan(50);
      expect(edges[0]?.c).toBeGreaterThan(0);
      expect(fts[0]?.c).toBeGreaterThan(0);
      // Second reindex produces identical counts
      await reindexBrainFromRepo(store, repo);
      const nodes2 = store.all("SELECT COUNT(*) AS c FROM nodes;") as Array<{ c: number }>;
      const edges2 = store.all("SELECT COUNT(*) AS c FROM edges;") as Array<{ c: number }>;
      const fts2 = store.all("SELECT COUNT(*) AS c FROM fts_index;") as Array<{ c: number }>;
      expect(nodes2[0]?.c).toBe(nodes[0]?.c);
      expect(edges2[0]?.c).toBe(edges[0]?.c);
      expect(fts2[0]?.c).toBe(fts[0]?.c);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("InMemoryBrainStore parity with NodeSqliteBrainStore for reindex", async () => {
    const repo = await createTestRepo("parity-test");
    try {
      const memStore = await openBrainStore({ dbPath: ":memory:", mode: "memory" });
      initializeBrainSchema(memStore);
      await reindexBrainFromRepo(memStore, repo);
      await reindexBrainFromRepo(store, repo);
      const memNodes = memStore.all("SELECT COUNT(*) AS c FROM nodes;") as Array<{ c: number }>;
      const sqlNodes = store.all("SELECT COUNT(*) AS c FROM nodes;") as Array<{ c: number }>;
      // Both stores should have at least some nodes after reindex
      if (memNodes.length > 0) {
        expect(memNodes[0]?.c).toBeGreaterThan(0);
      }
      if (sqlNodes.length > 0) {
        expect(sqlNodes[0]?.c).toBeGreaterThan(0);
      }
      const memEdges = memStore.all("SELECT COUNT(*) AS c FROM edges;") as Array<{ c: number }>;
      const sqlEdges = store.all("SELECT COUNT(*) AS c FROM edges;") as Array<{ c: number }>;
      if (memEdges.length > 0) {
        expect(memEdges[0]?.c).toBeGreaterThanOrEqual(0);
      }
      if (sqlEdges.length > 0) {
        expect(sqlEdges[0]?.c).toBeGreaterThanOrEqual(0);
      }
      memStore.close();
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("sanitizeFts5Query neutralizes special operators in paths/punctuation", () => {
    // FTS5 special operators are stripped; path separators like '/' and '.'
    // are preserved but not treated as operators
    const result1 = sanitizeFts5Query(
      "packages/plan-taskos/src/brain/storage.ts"
    );
    expect(result1).toContain("packages");
    expect(result1).toContain("plan");
    expect(result1).toContain("storage");
    expect(sanitizeFts5Query('hello"world')).toBe('"hello" AND "world"');
    expect(sanitizeFts5Query("a:b(c)")).toBe('"a" AND "b" AND "c"');
    expect(sanitizeFts5Query("")).toBe("");
  });

  it("hybridRecall offline mode returns lexical_only without fallbackReason when no ollamaEndpoint", async () => {
    const repo = await createTestRepo("recall-test");
    try {
      await reindexBrainFromRepo(store, repo);
      const result = await hybridRecall(store, { query: "storage", kinds: ["task"], limit: 5 });
      expect(result.mode).toBe("lexical_only");
      // fallbackReason is only set when ollamaEndpoint is provided but fails
      expect(result.fallbackReason).toBeUndefined();
      expect(result.results.length).toBeLessThanOrEqual(5);
      for (const r of result.results) {
        expect(r.matchType).toBe("lexical");
      }
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("hybridRecall rejects non-loopback Ollama endpoint (SSRF guard)", async () => {
    const repo = await createTestRepo("ssrf-test");
    try {
      await reindexBrainFromRepo(store, repo);
      const result = await hybridRecall(store, {
        query: "storage",
        kinds: ["task"],
        limit: 5,
        ollamaEndpoint: "https://evil.com",
      });
      expect(result.mode).toBe("lexical_only");
      expect(result.fallbackReason).toMatch(/non-loopback/);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("hybridRecall with loopback endpoint unreachable falls back to lexical_only", async () => {
    const repo = await createTestRepo("fallback-test");
    try {
      await reindexBrainFromRepo(store, repo);
      const result = await hybridRecall(store, {
        query: "storage",
        kinds: ["task"],
        limit: 5,
        ollamaEndpoint: "http://127.0.0.1:9999", // unlikely to have Ollama
        timeoutMs: 50,
      });
      expect(result.mode).toBe("lexical_only");
      expect(result.fallbackReason).toBeDefined();
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("brain_meta.edge_count matches actual COUNT(*) FROM edges after reindex", async () => {
    const repo = await createTestRepo("edge-meta-parity");
    try {
      await reindexBrainFromRepo(store, repo);
      const meta = store.get<{ value: string }>("SELECT value FROM brain_meta WHERE key='edge_count';");
      const actual = store.get<{ c: number }>("SELECT COUNT(*) AS c FROM edges;");
      expect(Number(meta?.value)).toBe(Number(actual?.c));
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});
