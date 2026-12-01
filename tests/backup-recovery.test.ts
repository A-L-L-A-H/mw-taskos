import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { recordEpisode } from "../src/brain/em-record.js";
import { scaffoldPlanBundle } from "../src/cli-commands-exec.js";

describe("disaster recovery: SQLite backup restore and Git .plan rebuild", () => {
  let root: string;
  let dbPath: string;
  let activeStore: BrainStorageDriver | undefined;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-dr-"));
    await mkdir(join(root, ".plan", ".brain"), { recursive: true });
    dbPath = join(root, ".plan", ".brain", "taskos.sqlite");
    activeStore = undefined;
  });

  afterEach(async () => {
    try {
      activeStore?.close();
    } catch {
      // Ignore if already closed inside test
    }
    await rm(root, { recursive: true, force: true });
  });

  it("restores corrupted SQLite Brain from a clean .bak snapshot with PRAGMA integrity_check ok", async () => {
    await scaffoldPlanBundle(root, "dr-plan", "Disaster Recovery Plan");

    const store = await openBrainStore({ dbPath });
    activeStore = store;
    initializeBrainSchema(store);
    const indexed = await reindexBrainFromRepo(store, root);
    expect(indexed.nodeCount).toBeGreaterThan(0);

    const summary = "DR drill pitfall: always checkpoint WAL before snapshot";
    const recorded = await recordEpisode(store, root, {
      summary,
      kind: "pitfall",
      owner_files: ["src/dr.ts"],
      plan_id: "dr-plan",
    });

    const preNodes = store.get<{ c: number }>("SELECT COUNT(*) AS c FROM nodes")?.c ?? 0;
    const preEpisodes = store.get<{ c: number }>("SELECT COUNT(*) AS c FROM episodic_memory")?.c ?? 0;
    expect(preNodes).toBeGreaterThan(0);
    expect(preEpisodes).toBe(1);

    // Close cleanly to flush WAL frames into the primary database file before copying.
    store.close();
    activeStore = undefined;
    const backupPath = `${dbPath}.bak`;
    await copyFile(dbPath, backupPath);

    // Simulate primary database + WAL corruption.
    await rm(`${dbPath}-wal`, { force: true });
    await rm(`${dbPath}-shm`, { force: true });
    await writeFile(dbPath, "CORRUPTED_SQLITE_HEADER_BYTES", "utf8");

    // Restore from .bak snapshot and verify SQLite integrity & row parity.
    await copyFile(backupPath, dbPath);
    const restored = await openBrainStore({ dbPath });
    activeStore = restored;

    const integrity = restored.get<{ integrity_check: string }>("PRAGMA integrity_check");
    expect(integrity?.integrity_check).toBe("ok");

    const postNodes = restored.get<{ c: number }>("SELECT COUNT(*) AS c FROM nodes")?.c ?? 0;
    const postEpisode = restored.get<{ episode_id: string; summary_redacted: string }>(
      "SELECT episode_id, summary_redacted FROM episodic_memory WHERE episode_id = ?",
      recorded.episode_id,
    );
    expect(postNodes).toBe(preNodes);
    expect(postEpisode?.summary_redacted).toBe(summary);
  });

  it("rebuilds the entire SQLite Brain from Git .plan shards and episodes.jsonl after total DB loss", async () => {
    await scaffoldPlanBundle(root, "dr-rebuild", "Git Rebuild Recovery Drill");

    const store = await openBrainStore({ dbPath });
    activeStore = store;
    initializeBrainSchema(store);
    await reindexBrainFromRepo(store, root);

    const recorded = await recordEpisode(store, root, {
      summary: "DR rebuild lesson: Git shards and episodes.jsonl remain authoritative",
      kind: "learned",
      owner_files: ["src/brain/ri-reindex.ts"],
      plan_id: "dr-rebuild",
    });

    const preNodes = store.get<{ c: number }>("SELECT COUNT(*) AS c FROM nodes")?.c ?? 0;
    expect(preNodes).toBeGreaterThan(0);

    // Simulate total loss of the derived SQLite Brain directory.
    store.close();
    activeStore = undefined;
    await rm(join(root, ".plan", ".brain"), { recursive: true, force: true });
    await mkdir(join(root, ".plan", ".brain"), { recursive: true });

    // Rebuild a fresh SQLite Brain solely from committed .plan/ artifacts.
    const rebuilt = await openBrainStore({ dbPath });
    activeStore = rebuilt;
    initializeBrainSchema(rebuilt);
    const rebuildResult = await reindexBrainFromRepo(rebuilt, root);

    const integrity = rebuilt.get<{ integrity_check: string }>("PRAGMA integrity_check");
    expect(integrity?.integrity_check).toBe("ok");

    const postNodes = rebuilt.get<{ c: number }>("SELECT COUNT(*) AS c FROM nodes")?.c ?? 0;
    const postEpisode = rebuilt.get<{ episode_id: string; summary_redacted: string }>(
      "SELECT episode_id, summary_redacted FROM episodic_memory WHERE episode_id = ?",
      recorded.episode_id,
    );
    expect(postNodes).toBe(preNodes);
    expect(rebuildResult.episodeCount).toBe(1);
    expect(postEpisode?.episode_id).toBe(recorded.episode_id);
  });
});
