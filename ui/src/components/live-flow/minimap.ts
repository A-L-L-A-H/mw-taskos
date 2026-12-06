import type { CameraState, WorldPoint, WorldRect } from "./types.js";

export const MINIMAP_WIDTH = 188;
export const MINIMAP_HEIGHT = 116;
export const MINIMAP_MARGIN = 14;
export const MINIMAP_PADDING = 8;

export interface MinimapFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly contentOriginX: number;
  readonly contentOriginY: number;
}

export function computeMinimapFrame(
  canvasWidth: number,
  canvasHeight: number,
  worldBounds: WorldRect
): MinimapFrame {
  const width = Math.min(MINIMAP_WIDTH, Math.max(120, canvasWidth * 0.26));
  const height = Math.min(MINIMAP_HEIGHT, Math.max(80, canvasHeight * 0.24));
  const x = Math.max(MINIMAP_MARGIN, canvasWidth - width - MINIMAP_MARGIN);
  const y = Math.max(MINIMAP_MARGIN, canvasHeight - height - MINIMAP_MARGIN);

  const innerW = Math.max(1, width - MINIMAP_PADDING * 2);
  const innerH = Math.max(1, height - MINIMAP_PADDING * 2);
  const scale = Math.min(
    innerW / Math.max(1, worldBounds.width),
    innerH / Math.max(1, worldBounds.height)
  );

  const scaledW = worldBounds.width * scale;
  const scaledH = worldBounds.height * scale;
  const contentOriginX = x + (width - scaledW) / 2;
  const contentOriginY = y + (height - scaledH) / 2;

  return { x, y, width, height, scale, contentOriginX, contentOriginY };
}

export function worldToMinimap(
  worldX: number,
  worldY: number,
  worldBounds: WorldRect,
  frame: MinimapFrame
): WorldPoint {
  return {
    x: frame.contentOriginX + (worldX - worldBounds.x) * frame.scale,
    y: frame.contentOriginY + (worldY - worldBounds.y) * frame.scale,
  };
}

export function isPointInMinimap(
  screenX: number,
  screenY: number,
  frame: MinimapFrame
): boolean {
  return (
    screenX >= frame.x &&
    screenX <= frame.x + frame.width &&
    screenY >= frame.y &&
    screenY <= frame.y + frame.height
  );
}

/**
 * Convert a click/drag inside the mini-map into a new centered CameraState.
 */
export function cameraFromMinimapPoint(
  screenX: number,
  screenY: number,
  canvasWidth: number,
  canvasHeight: number,
  worldBounds: WorldRect,
  frame: MinimapFrame,
  currentCamera: CameraState
): CameraState {
  const worldX = worldBounds.x + (screenX - frame.contentOriginX) / Math.max(1e-6, frame.scale);
  const worldY = worldBounds.y + (screenY - frame.contentOriginY) / Math.max(1e-6, frame.scale);
  const clampedX = Math.max(worldBounds.x, Math.min(worldBounds.x + worldBounds.width, worldX));
  const clampedY = Math.max(worldBounds.y, Math.min(worldBounds.y + worldBounds.height, worldY));

  return {
    zoom: currentCamera.zoom,
    offsetX: canvasWidth / 2 - clampedX * currentCamera.zoom,
    offsetY: canvasHeight / 2 - clampedY * currentCamera.zoom,
  };
}

export function computeMinimapViewportRect(
  canvasWidth: number,
  canvasHeight: number,
  worldBounds: WorldRect,
  frame: MinimapFrame,
  camera: CameraState
): WorldRect {
  const safeZoom = Math.max(0.1, camera.zoom);
  const visibleLeft = -camera.offsetX / safeZoom;
  const visibleTop = -camera.offsetY / safeZoom;
  const visibleW = canvasWidth / safeZoom;
  const visibleH = canvasHeight / safeZoom;

  const topLeft = worldToMinimap(visibleLeft, visibleTop, worldBounds, frame);
  const rawW = visibleW * frame.scale;
  const rawH = visibleH * frame.scale;

  const clampedX = Math.max(frame.x + 2, Math.min(frame.x + frame.width - 10, topLeft.x));
  const clampedY = Math.max(frame.y + 2, Math.min(frame.y + frame.height - 10, topLeft.y));
  const maxW = frame.x + frame.width - 2 - clampedX;
  const maxH = frame.y + frame.height - 2 - clampedY;

  return {
    x: clampedX,
    y: clampedY,
    width: Math.max(8, Math.min(maxW, rawW)),
    height: Math.max(8, Math.min(maxH, rawH)),
  };
}
