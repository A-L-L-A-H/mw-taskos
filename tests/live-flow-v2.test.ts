import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { WorldTileCache } from "../ui/src/components/live-flow/tiles.js";

const REPO_ROOT = join(import.meta.dirname, "..");
const CANVAS_PATH = join(
  REPO_ROOT,
  "ui/src/components/live-flow/LiveFlowCanvas.tsx",
);

describe("Live Flow v2 — p5 teardown safety (W5.04)", () => {
  it("removes the p5 instance before clearing the tile cache", async () => {
    const source = await readFile(CANVAS_PATH, "utf8");
    const instanceRemoveIdx = source.indexOf("instance.remove();");
    const tileClearIdx = source.lastIndexOf("tileCache.clear();");

    expect(instanceRemoveIdx).toBeGreaterThan(-1);
    expect(tileClearIdx).toBeGreaterThan(-1);
    // The p5 instance must be torn down first: p5.Graphics.remove() throws
    // `Cannot read properties of undefined (reading 'indexOf')` when the
    // owning p5 instance has already been removed.
    expect(instanceRemoveIdx).toBeLessThan(tileClearIdx);
  });

  it("keeps tile cache disposal idempotent when p5.Graphics.remove() throws", () => {
    const cache = new WorldTileCache<{ remove(): void }>(4);
    const coord = {
      key: "0:0",
      col: 0,
      row: 0,
      worldX: 0,
      worldY: 0,
      width: 1024,
      height: 1024,
    };

    cache.set(
      coord,
      {
        remove: vi.fn(() => {
          throw new TypeError(
            "Cannot read properties of undefined (reading 'indexOf')",
          );
        }),
      },
      "sig-1",
    );
    expect(cache.size).toBe(1);

    // clear() must not propagate the p5 teardown error and must still empty the cache.
    expect(() => cache.clear()).not.toThrow();
    expect(cache.size).toBe(0);

    // delete() on an unknown key is a no-op.
    expect(() => cache.delete("0:0")).not.toThrow();
    expect(cache.size).toBe(0);

    // set() over an existing key must also tolerate a throwing dispose().
    const cache2 = new WorldTileCache<{ remove(): void }>(4);
    cache2.set(coord, { remove: vi.fn() }, "sig-1");
    expect(() =>
      cache2.set(
        coord,
        {
          remove: vi.fn(() => {
            throw new TypeError(
              "Cannot read properties of undefined (reading 'indexOf')",
            );
          }),
        },
        "sig-2",
      ),
    ).not.toThrow();
    expect(cache2.size).toBe(1);
  });

  it("still disposes every cached graphics buffer exactly once on clear", () => {
    const cache = new WorldTileCache<{ remove(): void }>(8);
    const removed: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const key = `${i}:0`;
      cache.set(
        {
          key,
          col: i,
          row: 0,
          worldX: i * 100,
          worldY: 0,
          width: 100,
          height: 100,
        },
        {
          remove: vi.fn(() => {
            removed.push(key);
          }),
        },
        "sig-1",
      );
    }
    cache.clear();
    expect(removed.sort()).toEqual(["0:0", "1:0", "2:0"]);
    expect(cache.size).toBe(0);
  });
});
