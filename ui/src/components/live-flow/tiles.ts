import type { WorldRect } from "./types.js";

/**
 * Maximum offscreen tile size in CSS pixels.
 * Strictly <= 1024px so we never allocate oversized GPU textures (> 10000px).
 */
export const MAX_TILE_SIZE = 1024;
export const DEFAULT_TILE_SIZE = 1024;
export const MAX_TOTAL_CACHED_TILES = 36;
export const TILE_RASTER_DEBOUNCE_MS = 120;

export interface TileCoord {
  readonly key: string;
  readonly col: number;
  readonly row: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly width: number;
  readonly height: number;
}

export interface DisposableGraphics {
  remove(): void;
}

export interface CachedTileEntry<
  TGraphics extends DisposableGraphics = DisposableGraphics,
> {
  readonly coord: TileCoord;
  readonly graphics: TGraphics;
  readonly signature: string;
  lastUsedAt: number;
}

export function clampTileSize(tileSize: number): number {
  if (!Number.isFinite(tileSize) || tileSize <= 0) return DEFAULT_TILE_SIZE;
  return Math.max(128, Math.min(MAX_TILE_SIZE, Math.floor(tileSize)));
}

export function tileKey(col: number, row: number): string {
  return `${col}:${row}`;
}

/**
 * Compute world-space tiles intersecting the visible frustum, clamped to
 * worldBounds so offscreen allocations stay bounded and each tile is <= 1024px.
 */
export function computeVisibleTiles(
  worldBounds: WorldRect,
  visibleFrustum: WorldRect,
  tileSize = DEFAULT_TILE_SIZE,
): TileCoord[] {
  const size = clampTileSize(tileSize);

  const minX = Math.max(worldBounds.x, visibleFrustum.x);
  const minY = Math.max(worldBounds.y, visibleFrustum.y);
  const maxX = Math.min(
    worldBounds.x + worldBounds.width,
    visibleFrustum.x + visibleFrustum.width,
  );
  const maxY = Math.min(
    worldBounds.y + worldBounds.height,
    visibleFrustum.y + visibleFrustum.height,
  );

  if (maxX <= minX || maxY <= minY) return [];

  const startCol = Math.floor((minX - worldBounds.x) / size);
  const endCol = Math.floor((maxX - worldBounds.x - 0.001) / size);
  const startRow = Math.floor((minY - worldBounds.y) / size);
  const endRow = Math.floor((maxY - worldBounds.y - 0.001) / size);

  const tiles: TileCoord[] = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const worldY = worldBounds.y + row * size;
    const remainingH = worldBounds.y + worldBounds.height - worldY;
    const height = Math.max(1, Math.min(size, Math.ceil(remainingH)));

    for (let col = startCol; col <= endCol; col += 1) {
      const worldX = worldBounds.x + col * size;
      const remainingW = worldBounds.x + worldBounds.width - worldX;
      const width = Math.max(1, Math.min(size, Math.ceil(remainingW)));

      tiles.push({
        key: tileKey(col, row),
        col,
        row,
        worldX,
        worldY,
        width,
        height,
      });
    }
  }
  return tiles;
}

/**
 * Compute all tile coordinates needed to cover `worldBounds`.
 */
export function computeAllWorldTiles(
  worldBounds: WorldRect,
  tileSize = DEFAULT_TILE_SIZE,
): TileCoord[] {
  return computeVisibleTiles(worldBounds, worldBounds, tileSize);
}

/**
 * Bounded LRU tile cache that strictly calls `.remove()` on every evicted or
 * cleared offscreen `p5.Graphics` buffer (React 19 StrictMode safe).
 */
export class WorldTileCache<
  TGraphics extends DisposableGraphics = DisposableGraphics,
> {
  private readonly entries = new Map<string, CachedTileEntry<TGraphics>>();
  private readonly maxTiles: number;
  private clock = 0;

  constructor(maxTiles = MAX_TOTAL_CACHED_TILES) {
    this.maxTiles = Math.max(4, maxTiles);
  }

  get size(): number {
    return this.entries.size;
  }

  get(
    key: string,
    expectedSignature: string,
  ): CachedTileEntry<TGraphics> | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.signature !== expectedSignature) {
      this.delete(key);
      return undefined;
    }
    this.clock += 1;
    entry.lastUsedAt = this.clock;
    return entry;
  }

  set(
    coord: TileCoord,
    graphics: TGraphics,
    signature: string,
  ): CachedTileEntry<TGraphics> {
    const existing = this.entries.get(coord.key);
    if (existing) {
      try {
        existing.graphics.remove();
      } catch {
        // p5.Graphics.remove() can throw if p5 instance was already torn down.
        // Ignore — the entry is being replaced anyway.
      }
      this.entries.delete(coord.key);
    }
    this.clock += 1;
    const entry: CachedTileEntry<TGraphics> = {
      coord,
      graphics,
      signature,
      lastUsedAt: this.clock,
    };
    this.entries.set(coord.key, entry);
    this.evictIfNeeded();
    return entry;
  }

  delete(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    try {
      existing.graphics.remove();
    } catch {
      // p5.Graphics.remove() can throw if p5 instance was already torn down (StrictMode double-mount).
      // Ignore — the entry is being deleted anyway.
    }
    this.entries.delete(key);
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      try {
        entry.graphics.remove();
      } catch {
        // p5.Graphics.remove() can throw if p5 instance was already torn down (StrictMode double-mount).
        // Ignore — the cache is being cleared anyway.
      }
    }
    this.entries.clear();
  }

  private evictIfNeeded(): void {
    while (this.entries.size > this.maxTiles) {
      let oldestKey: string | null = null;
      let oldestTick = Number.POSITIVE_INFINITY;
      for (const [key, entry] of this.entries) {
        if (entry.lastUsedAt < oldestTick) {
          oldestTick = entry.lastUsedAt;
          oldestKey = key;
        }
      }
      if (!oldestKey) break;
      this.delete(oldestKey);
    }
  }
}

export function getSafePixelDensity(
  devicePixelRatio: number | undefined,
): number {
  const raw =
    typeof devicePixelRatio === "number" &&
    Number.isFinite(devicePixelRatio) &&
    devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  return Math.min(2, raw);
}
