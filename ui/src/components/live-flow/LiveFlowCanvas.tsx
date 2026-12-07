import { useEffect, useRef, useState } from "react";
import type p5 from "p5";
import {
  computeVisibleWorldRect,
  hitTestScene,
  isRectVisible,
  isSegmentVisible,
  screenToWorld,
  shouldRenderLabels,
} from "./layout.js";
import {
  cameraFromMinimapPoint,
  computeMinimapFrame,
  computeMinimapViewportRect,
  isPointInMinimap,
  worldToMinimap,
} from "./minimap.js";
import {
  getLiveFlowPalette,
  getLivenessVisualSpec,
  getTaskStatusColor,
  getTaskStatusShape,
  type LiveFlowPalette,
} from "./palette.js";
import { buildEcgFlatlinePoints, sampleTetherPulses } from "./pulses.js";
import {
  computeVisibleTiles,
  DEFAULT_TILE_SIZE,
  getSafePixelDensity,
  TILE_RASTER_DEBOUNCE_MS,
  WorldTileCache,
  type TileCoord,
} from "./tiles.js";
import type {
  CameraState,
  FlowAgentNode,
  FlowTaskNode,
  FlowWaveClusterNode,
  LiveFlowCanvasProps,
  LiveFlowScene,
  LiveFlowSkin,
} from "./types.js";

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

function drawStatusGlyph(
  g: p5.Graphics,
  shape: ReturnType<typeof getTaskStatusShape>,
  cx: number,
  cy: number,
  color: string,
): void {
  g.push();
  g.stroke(color);
  g.strokeWeight(1.8);
  g.noFill();
  if (shape === "check") {
    g.line(cx - 4, cy, cx - 1, cy + 3);
    g.line(cx - 1, cy + 3, cx + 5, cy - 3);
  } else if (shape === "gear") {
    g.circle(cx, cy, 8);
    g.fill(color);
    g.noStroke();
    g.circle(cx, cy, 3);
  } else if (shape === "bolt") {
    g.line(cx + 1, cy - 4, cx - 3, cy);
    g.line(cx - 3, cy, cx + 2, cy);
    g.line(cx + 2, cy, cx - 1, cy + 4);
  } else if (shape === "octagon") {
    g.beginShape();
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI / 4) * i + Math.PI / 8;
      g.vertex(cx + Math.cos(angle) * 5, cy + Math.sin(angle) * 5);
    }
    g.endShape(g.CLOSE);
  } else if (shape === "dash") {
    g.line(cx - 4, cy, cx + 4, cy);
  } else {
    g.fill(color);
    g.noStroke();
    g.circle(cx, cy, 5);
  }
  g.pop();
}

function drawStaticClusterPill(
  g: p5.Graphics,
  cluster: FlowWaveClusterNode,
  palette: LiveFlowPalette,
  showLabels: boolean,
): void {
  g.push();
  // Hard shadow
  g.noStroke();
  g.fill(palette.shadow);
  g.rect(
    cluster.x + palette.hardShadowOffset,
    cluster.y + palette.hardShadowOffset,
    cluster.width,
    cluster.height,
    18,
  );

  // Pill frame
  g.fill(palette.clusterFill);
  g.stroke(cluster.blocked > 0 ? palette.statusBlocked : palette.bandBorder);
  g.strokeWeight(palette.strokeWeightBase + 0.5);
  g.rect(cluster.x, cluster.y, cluster.width, cluster.height, 18);

  // Progress ring
  const ringX = cluster.x + 38;
  const ringY = cluster.y + cluster.height / 2;
  const ringD = 44;
  g.noFill();
  g.stroke(palette.clusterRingTrack);
  g.strokeWeight(5);
  g.circle(ringX, ringY, ringD);

  if (cluster.progress > 0) {
    g.stroke(palette.clusterRingFill);
    g.strokeWeight(5);
    g.arc(
      ringX,
      ringY,
      ringD,
      ringD,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * Math.min(1, cluster.progress),
    );
  }

  if (showLabels) {
    g.noStroke();
    g.fill(palette.textPrimary);
    g.textAlign(g.CENTER, g.CENTER);
    g.textSize(10);
    g.text(`${Math.round(cluster.progress * 100)}%`, ringX, ringY);

    g.textAlign(g.LEFT, g.TOP);
    g.textSize(12);
    g.fill(palette.textPrimary);
    g.text(
      truncateLabel(`${cluster.waveId} · ${cluster.title}`, 24),
      cluster.x + 70,
      cluster.y + 14,
    );

    g.textSize(10);
    g.fill(palette.textSecondary);
    g.text(
      `${cluster.done}/${cluster.total} done · ${cluster.active} active · ${cluster.blocked} blocked`,
      cluster.x + 70,
      cluster.y + 36,
    );

    g.fill(palette.nodeSelected);
    g.text("Click to expand wave cluster (+)", cluster.x + 70, cluster.y + 56);
  }
  g.pop();
}

function drawStaticTaskNode(
  g: p5.Graphics,
  node: FlowTaskNode,
  palette: LiveFlowPalette,
  showLabels: boolean,
): void {
  const statusColor = getTaskStatusColor(node.status, node.ready, palette);
  const shape = getTaskStatusShape(node.status, node.ready);

  g.push();
  // Hard comic / studio shadow
  g.noStroke();
  g.fill(palette.shadow);
  g.rect(
    node.x + palette.hardShadowOffset,
    node.y + palette.hardShadowOffset,
    node.width,
    node.height,
    6,
  );

  // Blocker halo if waiting on incomplete upstream dependency
  if (node.hasIncompleteBlocker) {
    g.noFill();
    g.stroke(palette.edgeBlockerGlow);
    g.strokeWeight(3);
    g.rect(node.x - 3, node.y - 3, node.width + 6, node.height + 6, 8);
  }

  // Main body
  g.fill(palette.nodeFill);
  g.stroke(node.onCriticalPath ? palette.edgeCritical : palette.nodeBorder);
  g.strokeWeight(
    node.onCriticalPath
      ? palette.strokeWeightBase + 0.8
      : palette.strokeWeightBase,
  );
  g.rect(node.x, node.y, node.width, node.height, 6);

  // Status accent strip on left
  g.noStroke();
  g.fill(statusColor);
  g.rect(node.x + 1, node.y + 1, 5, node.height - 2, 5, 0, 0, 5);

  // Shape glyph for color-blind accessibility
  drawStatusGlyph(g, shape, node.x + node.width - 16, node.y + 16, statusColor);

  if (showLabels) {
    g.noStroke();
    g.textAlign(g.LEFT, g.TOP);
    g.fill(statusColor);
    g.textSize(11);
    g.text(truncateLabel(node.code, 12), node.x + 12, node.y + 8);

    g.fill(palette.textPrimary);
    g.textSize(10);
    g.text(truncateLabel(node.title, 22), node.x + 12, node.y + 24);

    g.fill(palette.textSecondary);
    g.textSize(9);
    g.text(
      `${node.tier || "std"} · ${node.risk || "R1"} · #${node.attempts}`,
      node.x + 12,
      node.y + 40,
    );
  }
  g.pop();
}

function rasterizeStaticTile(
  p: p5,
  coord: TileCoord,
  scene: LiveFlowScene,
  palette: LiveFlowPalette,
  showLabels: boolean,
  density: number,
): p5.Graphics {
  const g = p.createGraphics(coord.width, coord.height);
  g.pixelDensity(density);
  g.clear();
  g.push();
  g.translate(-coord.worldX, -coord.worldY);

  const tileRect = {
    x: coord.worldX - 16,
    y: coord.worldY - 16,
    width: coord.width + 32,
    height: coord.height + 32,
  };

  // Subtle coordinate grid
  const gridStep = 48;
  const startGridX = Math.floor(coord.worldX / gridStep) * gridStep;
  const startGridY = Math.floor(coord.worldY / gridStep) * gridStep;
  g.stroke(palette.gridLine);
  g.strokeWeight(1);
  for (let gx = startGridX; gx <= coord.worldX + coord.width; gx += gridStep) {
    g.line(gx, coord.worldY, gx, coord.worldY + coord.height);
  }
  for (let gy = startGridY; gy <= coord.worldY + coord.height; gy += gridStep) {
    g.line(coord.worldX, gy, coord.worldX + coord.width, gy);
  }

  // Wave bands
  for (const band of scene.waveBands) {
    if (!isRectVisible(band.rect, tileRect)) continue;
    g.push();
    g.fill(palette.bandFill);
    g.stroke(palette.bandBorder);
    g.strokeWeight(palette.strokeWeightBase);
    g.rect(band.rect.x, band.rect.y, band.rect.width, band.rect.height, 10);

    if (showLabels) {
      g.noStroke();
      g.fill(palette.bandHeaderText);
      g.textAlign(g.LEFT, g.TOP);
      g.textSize(11);
      g.text(
        truncateLabel(
          `${band.waveId} · ${band.title} (${band.done}/${band.total})`,
          30,
        ),
        band.rect.x + 12,
        band.rect.y + 11,
      );
    }
    g.pop();
  }

  // Dependency edges (with Blocker Glow)
  for (const edge of scene.dependencyEdges) {
    if (!isSegmentVisible(edge.fromX, edge.fromY, edge.toX, edge.toY, tileRect))
      continue;
    const dx = Math.max(28, Math.abs(edge.toX - edge.fromX) * 0.45);
    g.push();
    g.noFill();
    if (edge.isBlockerGlow) {
      g.stroke(palette.edgeBlockerGlow);
      g.strokeWeight(5);
      const ctx = g.drawingContext as CanvasRenderingContext2D;
      ctx.save();
      ctx.globalAlpha = 0.28;
      g.bezier(
        edge.fromX,
        edge.fromY,
        edge.fromX + dx,
        edge.fromY,
        edge.toX - dx,
        edge.toY,
        edge.toX,
        edge.toY,
      );
      ctx.restore();

      g.stroke(palette.edgeBlockerGlow);
      g.strokeWeight(2);
      g.bezier(
        edge.fromX,
        edge.fromY,
        edge.fromX + dx,
        edge.fromY,
        edge.toX - dx,
        edge.toY,
        edge.toX,
        edge.toY,
      );
    } else {
      g.stroke(
        edge.onCriticalPath ? palette.edgeCritical : palette.edgeDefault,
      );
      g.strokeWeight(edge.onCriticalPath ? 2.2 : 1.3);
      g.bezier(
        edge.fromX,
        edge.fromY,
        edge.fromX + dx,
        edge.fromY,
        edge.toX - dx,
        edge.toY,
        edge.toX,
        edge.toY,
      );
    }

    // Directional arrowhead
    g.fill(
      edge.isBlockerGlow
        ? palette.edgeBlockerGlow
        : edge.onCriticalPath
          ? palette.edgeCritical
          : palette.edgeDefault,
    );
    g.noStroke();
    g.triangle(
      edge.toX,
      edge.toY,
      edge.toX - 7,
      edge.toY - 3.5,
      edge.toX - 7,
      edge.toY + 3.5,
    );
    g.pop();
  }

  // Collapsed wave cluster pills
  for (const cluster of scene.clusters) {
    if (!isRectVisible(cluster, tileRect)) continue;
    drawStaticClusterPill(g, cluster, palette, showLabels);
  }

  // Expanded task nodes
  for (const node of scene.taskNodes) {
    if (!isRectVisible(node, tileRect)) continue;
    drawStaticTaskNode(g, node, palette, showLabels);
  }

  g.pop();
  return g;
}

function drawAgentNode(
  p: p5,
  agent: FlowAgentNode,
  palette: LiveFlowPalette,
  skin: LiveFlowSkin,
  elapsedSec: number,
  reducedMotion: boolean,
  showLabels: boolean,
  selected: boolean,
): void {
  const spec = getLivenessVisualSpec(agent.liveness, skin);
  const ctx = p.drawingContext as CanvasRenderingContext2D;
  const r = agent.radius;

  p.push();
  // Selection highlight
  if (selected) {
    p.noFill();
    p.stroke(palette.nodeSelected);
    p.strokeWeight(3);
    p.circle(agent.x, agent.y, (r + 10) * 2);
  }

  // Outer liveness ring channel
  if (spec.ring === "breathing") {
    const breath = reducedMotion ? 0.5 : (Math.sin(elapsedSec * 2.2) + 1) * 0.5;
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(2);
    ctx.save();
    ctx.globalAlpha = 0.45 + breath * 0.45;
    p.circle(agent.x, agent.y, (r + 4 + breath * 4) * 2);
    ctx.restore();
  } else if (spec.ring === "clockwise-arc") {
    const angle = reducedMotion ? 0 : elapsedSec * 2.4;
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(3);
    p.arc(
      agent.x,
      agent.y,
      (r + 6) * 2,
      (r + 6) * 2,
      angle,
      angle + Math.PI * 1.25,
    );
    p.stroke(spec.accentColor);
    p.strokeWeight(1.5);
    p.arc(
      agent.x,
      agent.y,
      (r + 6) * 2,
      (r + 6) * 2,
      angle + Math.PI * 1.4,
      angle + Math.PI * 1.8,
    );
  } else if (spec.ring === "dashed-orange") {
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(2.5);
    ctx.save();
    ctx.setLineDash([6, 4]);
    p.circle(agent.x, agent.y, (r + 6) * 2);
    ctx.restore();
  } else if (spec.ring === "double-red") {
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(2.5);
    p.circle(agent.x, agent.y, (r + 4) * 2);
    p.circle(agent.x, agent.y, (r + 9) * 2);
  }

  // Main disk
  p.fill(palette.nodeFill);
  p.stroke(spec.color);
  p.strokeWeight(palette.strokeWeightBase + 0.5);
  p.circle(agent.x, agent.y, r * 2);

  // Inner color-blind shape glyph
  if (spec.shape === "solid-circle") {
    p.noStroke();
    p.fill(spec.color);
    p.circle(agent.x, agent.y, 12);
  } else if (spec.shape === "rotating-arc") {
    const spin = reducedMotion ? 0.3 : elapsedSec * 3.1;
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(2.6);
    p.arc(agent.x, agent.y, 18, 18, spin, spin + Math.PI * 1.35);
    p.noStroke();
    p.fill(spec.accentColor);
    p.circle(agent.x, agent.y, 5);
  } else if (spec.shape === "warning-triangle") {
    p.fill(spec.color);
    p.stroke(palette.ink);
    p.strokeWeight(1.2);
    p.triangle(
      agent.x,
      agent.y - 9,
      agent.x - 9,
      agent.y + 7,
      agent.x + 9,
      agent.y + 7,
    );
    p.stroke(palette.ink);
    p.strokeWeight(1.8);
    p.line(agent.x, agent.y - 4, agent.x, agent.y + 2);
    p.point(agent.x, agent.y + 5);
  } else if (spec.shape === "dead-x-ecg") {
    p.stroke(spec.color);
    p.strokeWeight(3);
    p.line(agent.x - 8, agent.y - 8, agent.x + 8, agent.y + 8);
    p.line(agent.x + 8, agent.y - 8, agent.x - 8, agent.y + 8);

    // ECG flatline trace below dead/crashed/zombie node
    const ecgPts = buildEcgFlatlinePoints(agent.x, agent.y + r + 14, 52);
    p.noFill();
    p.stroke(spec.color);
    p.strokeWeight(1.8);
    p.beginShape();
    for (const pt of ecgPts) {
      p.vertex(pt.x, pt.y);
    }
    p.endShape();
  }

  if (showLabels) {
    p.noStroke();
    p.textAlign(p.CENTER, p.TOP);
    p.fill(palette.textPrimary);
    p.textSize(10);
    const labelY = spec.hasEcgFlatline ? agent.y + r + 21 : agent.y + r + 10;
    p.text(truncateLabel(agent.name, 18), agent.x, labelY);

    p.fill(spec.color);
    p.textSize(9);
    p.text(
      `${spec.badgeGlyph} ${spec.label} · ${agent.modelTier}`,
      agent.x,
      labelY + 12,
    );
  }
  p.pop();
}

function drawMinimap(
  p: p5,
  scene: LiveFlowScene,
  palette: LiveFlowPalette,
  camera: CameraState,
): void {
  const frame = computeMinimapFrame(p.width, p.height, scene.worldBounds);
  const vp = computeMinimapViewportRect(
    p.width,
    p.height,
    scene.worldBounds,
    frame,
    camera,
  );

  p.push();
  p.fill(palette.minimapBg);
  p.stroke(palette.bandBorder);
  p.strokeWeight(1.8);
  p.rect(frame.x, frame.y, frame.width, frame.height, 6);

  // Wave bands on minimap
  p.noStroke();
  p.fill(palette.bandFill);
  for (const band of scene.waveBands) {
    const pos = worldToMinimap(
      band.rect.x,
      band.rect.y,
      scene.worldBounds,
      frame,
    );
    p.rect(
      pos.x,
      pos.y,
      Math.max(3, band.rect.width * frame.scale),
      Math.max(3, band.rect.height * frame.scale),
    );
  }

  // Task / Cluster dots
  for (const cluster of scene.clusters) {
    const pos = worldToMinimap(cluster.x, cluster.y, scene.worldBounds, frame);
    p.fill(
      cluster.blocked > 0 ? palette.statusBlocked : palette.clusterRingFill,
    );
    p.rect(
      pos.x,
      pos.y,
      Math.max(4, cluster.width * frame.scale),
      Math.max(3, cluster.height * frame.scale),
    );
  }
  for (const node of scene.taskNodes) {
    const pos = worldToMinimap(node.x, node.y, scene.worldBounds, frame);
    p.fill(getTaskStatusColor(node.status, node.ready, palette));
    p.rect(
      pos.x,
      pos.y,
      Math.max(2, node.width * frame.scale),
      Math.max(2, node.height * frame.scale),
    );
  }

  // Agents on minimap
  for (const agent of scene.agents) {
    const pos = worldToMinimap(agent.x, agent.y, scene.worldBounds, frame);
    const spec = getLivenessVisualSpec(agent.liveness, palette.skin);
    p.fill(spec.color);
    p.circle(pos.x, pos.y, 4);
  }

  // Viewport rectangle
  p.noFill();
  p.stroke(palette.minimapViewport);
  p.strokeWeight(1.8);
  p.rect(vp.x, vp.y, vp.width, vp.height, 2);
  p.pop();
}

export function LiveFlowCanvas({
  scene,
  skin,
  selectedTaskCode,
  selectedAgentName,
  changedTaskCodes,
  reducedMotion,
  camera,
  onCameraChange,
  onSelectTask,
  onSelectAgent,
  onToggleWave,
}: LiveFlowCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const p5Ref = useRef<p5 | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // Latest props ref so the p5 instance reads fresh state without re-creating the canvas.
  const stateRef = useRef({
    scene,
    skin,
    selectedTaskCode,
    selectedAgentName,
    changedTaskCodes,
    reducedMotion,
    camera,
    onCameraChange,
    onSelectTask,
    onSelectAgent,
    onToggleWave,
  });

  stateRef.current = {
    scene,
    skin,
    selectedTaskCode,
    selectedAgentName,
    changedTaskCodes,
    reducedMotion,
    camera,
    onCameraChange,
    onSelectTask,
    onSelectAgent,
    onToggleWave,
  };

  const rasterTriggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let instance: p5 | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const tileCache = new WorldTileCache<p5.Graphics>();

    let activeSignature = "";
    let pendingSignature = "";
    let draggingCanvas = false;
    let draggingMinimap = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartCam: CameraState = stateRef.current.camera;

    const computeTileSignature = () => {
      const cur = stateRef.current;
      const labelMode = shouldRenderLabels(cur.camera.zoom) ? "L1" : "L0";
      return `${cur.scene.structureKey}|${cur.skin}|${labelMode}`;
    };

    const scheduleTileRefresh = () => {
      const nextSig = computeTileSignature();
      if (nextSig === activeSignature && nextSig === pendingSignature) return;
      pendingSignature = nextSig;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (cancelled) return;
        activeSignature = pendingSignature;
        tileCache.clear();
        if (instance && stateRef.current.reducedMotion) {
          instance.redraw();
        }
      }, TILE_RASTER_DEBOUNCE_MS);
    };

    rasterTriggerRef.current = () => {
      scheduleTileRefresh();
      if (instance) {
        if (stateRef.current.reducedMotion) {
          instance.noLoop();
          instance.redraw();
        } else {
          instance.loop();
        }
      }
    };

    const boot = async () => {
      try {
        // p5's bundled regenerator-runtime runs `try { regeneratorRuntime = rt } catch {
        // Function("r", "regeneratorRuntime = r")(rt) }` at module scope. ES modules
        // are strict mode, so the bare assignment throws a ReferenceError unless the
        // binding already exists on the global object, and the CSP (no 'unsafe-eval')
        // turns the Function() fallback into a fatal EvalError. Pre-declaring the
        // global binding makes the try-branch succeed so the fallback never runs and
        // the CSP stays strict.
        const globalScope = globalThis as typeof globalThis & {
          regeneratorRuntime?: unknown;
        };
        if (!("regeneratorRuntime" in globalScope)) {
          Object.defineProperty(globalThis, "regeneratorRuntime", {
            value: undefined,
            writable: true,
            configurable: true,
            enumerable: false,
          });
        }
        const mod = await import("p5");
        if (cancelled || !hostRef.current) return;

        const rawDefault =
          (mod as unknown as { default?: unknown }).default ?? mod;
        const P5Ctor = (
          typeof rawDefault === "function"
            ? rawDefault
            : (rawDefault as { default?: typeof p5 })?.default
        ) as typeof p5;
        if (typeof P5Ctor !== "function") {
          throw new Error("Unable to resolve offline p5 constructor");
        }
        const density = getSafePixelDensity(window.devicePixelRatio);
        activeSignature = computeTileSignature();
        pendingSignature = activeSignature;

        const sketch = (p: p5) => {
          p.setup = () => {
            const width = Math.max(320, host.clientWidth || 880);
            const height = Math.max(420, host.clientHeight || 560);
            p.createCanvas(width, height);
            p.pixelDensity(density);
            p.textFont("JetBrains Mono, ui-monospace, monospace");
            p.frameRate(30);
            if (stateRef.current.reducedMotion) {
              p.noLoop();
              p.redraw();
            }
          };

          p.draw = () => {
            const cur = stateRef.current;
            const palette = getLiveFlowPalette(cur.skin);
            const cam = cur.camera;
            const showLabels = shouldRenderLabels(cam.zoom);
            const elapsedSec = p.millis() / 1000;

            p.background(palette.background);

            const frustum = computeVisibleWorldRect(
              p.width,
              p.height,
              cam,
              128,
            );
            const visibleTiles = computeVisibleTiles(
              cur.scene.worldBounds,
              frustum,
              DEFAULT_TILE_SIZE,
            );

            p.push();
            p.translate(cam.offsetX, cam.offsetY);
            p.scale(cam.zoom);

            // 1. Static cached DAG world-space tiles (<= 1024px each)
            const sig = activeSignature || computeTileSignature();
            for (const coord of visibleTiles) {
              let entry = tileCache.get(coord.key, sig);
              if (!entry) {
                const gfx = rasterizeStaticTile(
                  p,
                  coord,
                  cur.scene,
                  palette,
                  showLabels,
                  density,
                );
                entry = tileCache.set(coord, gfx, sig);
              }
              p.image(
                entry.graphics,
                coord.worldX,
                coord.worldY,
                coord.width,
                coord.height,
              );
            }

            // 2. Highlight overlays for selected / changed task nodes
            for (const node of cur.scene.taskNodes) {
              const isSelected = cur.selectedTaskCode === node.code;
              const isChanged = Boolean(cur.changedTaskCodes?.has(node.code));
              if (!isSelected && !isChanged) continue;
              if (!isRectVisible(node, frustum)) continue;
              p.push();
              p.noFill();
              p.stroke(isSelected ? palette.nodeSelected : palette.nodeChanged);
              p.strokeWeight(isSelected ? 3.2 : 2.2);
              p.rect(
                node.x - 4,
                node.y - 4,
                node.width + 8,
                node.height + 8,
                8,
              );
              p.pop();
            }

            // 3. Escalation arcs (frustum culled)
            const ctx = p.drawingContext as CanvasRenderingContext2D;
            for (const arc of cur.scene.escalationArcs) {
              if (
                !isSegmentVisible(
                  arc.fromX,
                  arc.fromY,
                  arc.toX,
                  arc.toY,
                  frustum,
                )
              )
                continue;
              p.push();
              p.noFill();
              p.stroke(palette.escalationArc);
              p.strokeWeight(1.8);
              ctx.save();
              ctx.setLineDash([7, 5]);
              p.beginShape();
              p.vertex(arc.fromX, arc.fromY);
              p.quadraticVertex(arc.ctrlX, arc.ctrlY, arc.toX, arc.toY);
              p.endShape();
              ctx.restore();
              p.pop();
            }

            // 4. Fleet hierarchy edges (coordinator -> child subagents / Magpie waves)
            for (const hEdge of cur.scene.hierarchyEdges) {
              if (
                !isSegmentVisible(
                  hEdge.fromX,
                  hEdge.fromY,
                  hEdge.toX,
                  hEdge.toY,
                  frustum,
                )
              )
                continue;
              const midY = (hEdge.fromY + hEdge.toY) / 2;
              p.push();
              p.noFill();
              p.stroke(palette.edgeHierarchy);
              p.strokeWeight(1.8);
              p.bezier(
                hEdge.fromX,
                hEdge.fromY,
                hEdge.fromX,
                midY,
                hEdge.toX,
                midY,
                hEdge.toX,
                hEdge.toY,
              );
              p.pop();
            }

            // 5. Curved lease tethers + animated packet pulses
            for (const tether of cur.scene.leaseTethers) {
              if (
                !isSegmentVisible(
                  tether.fromX,
                  tether.fromY,
                  tether.toX,
                  tether.toY,
                  frustum,
                )
              )
                continue;
              const spec = getLivenessVisualSpec(tether.liveness, cur.skin);
              p.push();
              p.noFill();
              p.stroke(spec.color);
              p.strokeWeight(spec.hasPulses ? 2.4 : 1.8);
              ctx.save();
              if (spec.group === "stalled") ctx.setLineDash([8, 6]);
              else if (spec.group === "dead") ctx.setLineDash([3, 5]);
              p.bezier(
                tether.fromX,
                tether.fromY,
                tether.ctrl1X,
                tether.ctrl1Y,
                tether.ctrl2X,
                tether.ctrl2Y,
                tether.toX,
                tether.toY,
              );
              ctx.restore();

              const pulses = sampleTetherPulses(
                tether,
                elapsedSec,
                cur.reducedMotion,
              );
              for (const pulse of pulses) {
                p.noStroke();
                p.fill(spec.accentColor);
                ctx.save();
                ctx.globalAlpha = pulse.alpha / 255;
                p.circle(pulse.x, pulse.y, pulse.radius * 2);
                ctx.restore();
              }
              p.pop();
            }

            // 6. Fleet & subagent nodes (Color + Shape liveness channels)
            for (const agent of cur.scene.agents) {
              const box = {
                x: agent.x - agent.radius - 32,
                y: agent.y - agent.radius - 16,
                width: (agent.radius + 32) * 2,
                height: (agent.radius + 36) * 2,
              };
              if (!isRectVisible(box, frustum)) continue;
              drawAgentNode(
                p,
                agent,
                palette,
                cur.skin,
                elapsedSec,
                cur.reducedMotion,
                showLabels,
                cur.selectedAgentName === agent.name,
              );
            }

            p.pop();

            // 7. Interactive Mini-Map viewport (screen space)
            drawMinimap(p, cur.scene, palette, cam);
          };

          p.mousePressed = () => {
            if (
              p.mouseX < 0 ||
              p.mouseY < 0 ||
              p.mouseX > p.width ||
              p.mouseY > p.height
            ) {
              return;
            }
            const cur = stateRef.current;
            const mmFrame = computeMinimapFrame(
              p.width,
              p.height,
              cur.scene.worldBounds,
            );
            if (isPointInMinimap(p.mouseX, p.mouseY, mmFrame)) {
              draggingMinimap = true;
              dragMoved = true;
              const nextCam = cameraFromMinimapPoint(
                p.mouseX,
                p.mouseY,
                p.width,
                p.height,
                cur.scene.worldBounds,
                mmFrame,
                cur.camera,
              );
              cur.onCameraChange(nextCam);
              return;
            }
            draggingCanvas = true;
            dragMoved = false;
            dragStartX = p.mouseX;
            dragStartY = p.mouseY;
            dragStartCam = cur.camera;
          };

          p.mouseDragged = () => {
            const cur = stateRef.current;
            if (draggingMinimap) {
              const mmFrame = computeMinimapFrame(
                p.width,
                p.height,
                cur.scene.worldBounds,
              );
              const nextCam = cameraFromMinimapPoint(
                p.mouseX,
                p.mouseY,
                p.width,
                p.height,
                cur.scene.worldBounds,
                mmFrame,
                cur.camera,
              );
              cur.onCameraChange(nextCam);
              return;
            }
            if (!draggingCanvas) return;
            const dx = p.mouseX - dragStartX;
            const dy = p.mouseY - dragStartY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
              dragMoved = true;
            }
            cur.onCameraChange({
              zoom: dragStartCam.zoom,
              offsetX: dragStartCam.offsetX + dx,
              offsetY: dragStartCam.offsetY + dy,
            });
          };

          p.mouseReleased = () => {
            const wasCanvasClick = draggingCanvas && !dragMoved;
            draggingCanvas = false;
            draggingMinimap = false;
            if (!wasCanvasClick) return;
            if (
              p.mouseX < 0 ||
              p.mouseY < 0 ||
              p.mouseX > p.width ||
              p.mouseY > p.height
            )
              return;

            const cur = stateRef.current;
            const worldPt = screenToWorld(p.mouseX, p.mouseY, cur.camera);
            const hit = hitTestScene(cur.scene, worldPt.x, worldPt.y);
            if (!hit) return;
            if (hit.kind === "task") {
              cur.onSelectAgent(null);
              cur.onSelectTask(hit.node.code);
            } else if (hit.kind === "cluster") {
              cur.onToggleWave(hit.cluster.waveId);
            } else if (hit.kind === "agent") {
              cur.onSelectAgent(hit.agent.name);
              if (hit.agent.taskCode) {
                cur.onSelectTask(hit.agent.taskCode);
              }
            }
          };

          p.mouseWheel = (event: WheelEvent) => {
            if (
              p.mouseX < 0 ||
              p.mouseY < 0 ||
              p.mouseX > p.width ||
              p.mouseY > p.height
            ) {
              return true;
            }
            event.preventDefault();
            const cur = stateRef.current;
            const zoomFactor = event.deltaY > 0 ? 0.9 : 1.11;
            const nextZoom = Math.max(
              0.2,
              Math.min(2.2, cur.camera.zoom * zoomFactor),
            );
            const before = screenToWorld(p.mouseX, p.mouseY, cur.camera);
            const nextOffsetX = p.mouseX - before.x * nextZoom;
            const nextOffsetY = p.mouseY - before.y * nextZoom;
            cur.onCameraChange({
              zoom: nextZoom,
              offsetX: nextOffsetX,
              offsetY: nextOffsetY,
            });
            return false;
          };
        };

        instance = new P5Ctor(sketch, host);
        p5Ref.current = instance;
        setReady(true);

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (cancelled || !instance || !hostRef.current) return;
            const w = Math.max(320, hostRef.current.clientWidth || 880);
            const h = Math.max(420, hostRef.current.clientHeight || 560);
            instance.resizeCanvas(w, h);
            if (stateRef.current.reducedMotion) {
              instance.redraw();
            }
          });
          resizeObserver.observe(host);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Failed to initialize p5 canvas",
          );
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      rasterTriggerRef.current = null;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      // Remove p5 instance FIRST so its renderer and element registry are still
      // alive when we clear the tile cache. Calling p5.Graphics.remove() after
      // instance.remove() triggers 'indexOf' on undefined in p5.Element.remove().
      if (instance) {
        instance.remove();
        instance = null;
      }
      tileCache.clear();
      p5Ref.current = null;
    };
  }, []);

  // Trigger debounced tile invalidation and reduced-motion redraws on state updates.
  useEffect(() => {
    rasterTriggerRef.current?.();
  }, [
    scene,
    skin,
    selectedTaskCode,
    selectedAgentName,
    changedTaskCodes,
    reducedMotion,
    camera,
  ]);

  return (
    <div className="obs-live-flow-canvas-wrap" data-skin={skin}>
      <div
        ref={hostRef}
        className="obs-live-flow-canvas-host"
        role="img"
        aria-label={`Live Flow Studio canvas for plan ${scene.planId}: ${scene.agents.length} agents, ${scene.taskNodes.length} visible tasks, ${scene.clusters.length} collapsed wave clusters`}
        data-testid="live-flow-canvas"
      />
      {!ready && !loadError && (
        <div className="obs-live-flow-loading" role="status">
          Loading offline p5 Live Flow canvas…
        </div>
      )}
      {loadError && (
        <div className="obs-live-flow-error" role="alert">
          Canvas failed to initialize: {loadError}
        </div>
      )}
    </div>
  );
}
