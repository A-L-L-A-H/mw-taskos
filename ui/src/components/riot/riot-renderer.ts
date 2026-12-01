/**
 * HTML5 Canvas Persona-5 / MoonWitness Riot Stage renderer.
 * Draws layered backdrops, jagged lightning beams, comic starburst callouts,
 * agent diamonds, squad character avatars, wave folders, and the crowned Boss orb.
 */

import type { PortraitKey, RiotBeam, RiotCallout, RiotNode, RiotSceneGraph } from "./riot-types";

export interface RiotRenderState {
  readonly graph: RiotSceneGraph;
  readonly nowMs: number;
  readonly backdropImg: HTMLImageElement | null;
  readonly portraits: Partial<Record<PortraitKey, HTMLImageElement>>;
  readonly bossImg?: HTMLImageElement | null;
  readonly stampImg?: HTMLImageElement | null;
  readonly callouts: readonly RiotCallout[];
  readonly riotFx: boolean;
  readonly camOn: boolean;
  readonly reducedMotion: boolean;
  readonly clashIntensity: number; // 0..1 decaying after CLASH!!
  readonly hoveredNodeId: string | null;
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function pseudoNoise(seed: number, step: number): number {
  const x = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function drawCoverBackdrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  w: number,
  h: number,
  nowMs: number,
  camOn: boolean,
  reducedMotion: boolean,
): void {
  ctx.fillStyle = "#08090f";
  ctx.fillRect(0, 0, w, h);

  if (img && img.complete && img.naturalWidth > 0) {
    const scaleBase = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const camZoom = camOn && !reducedMotion ? 1.04 + Math.sin(nowMs * 0.0007) * 0.025 : 1.02;
    const drawW = img.naturalWidth * scaleBase * camZoom;
    const drawH = img.naturalHeight * scaleBase * camZoom;
    const driftX = camOn && !reducedMotion ? Math.sin(nowMs * 0.0005) * 14 : 0;
    const driftY = camOn && !reducedMotion ? Math.cos(nowMs * 0.0004) * 8 : 0;
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.drawImage(img, (w - drawW) / 2 + driftX, (h - drawH) / 2 + driftY, drawW, drawH);
    ctx.restore();
  }

  // Deep comic contrast vignette so foreground neon beams & nodes remain readable
  const grad = ctx.createRadialGradient(w * 0.55, h * 0.45, Math.min(w, h) * 0.15, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
  grad.addColorStop(0, "rgba(10, 12, 22, 0.22)");
  grad.addColorStop(0.65, "rgba(8, 10, 18, 0.52)");
  grad.addColorStop(1, "rgba(4, 6, 12, 0.84)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function drawLightningBeam(
  ctx: CanvasRenderingContext2D,
  from: RiotNode,
  to: RiotNode,
  beam: RiotBeam,
  nowMs: number,
  riotFx: boolean,
  reducedMotion: boolean,
  dimmed: boolean,
  clashIntensity: number,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return;

  const nx = -dy / dist;
  const ny = dx / dist;
  const segments = Math.max(4, Math.min(8, Math.floor(dist / 65)));
  const animBucket = riotFx && !reducedMotion ? Math.floor(nowMs / 130) : 1;
  const amp = (riotFx ? 15 : 8) + clashIntensity * 14;

  const pts: Array<{ x: number; y: number }> = [{ x: from.x, y: from.y }];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const jitter = (pseudoNoise(beam.seed + animBucket * 0.37, i) - 0.5) * 2 * amp;
    pts.push({
      x: from.x + dx * t + nx * jitter,
      y: from.y + dy * t + ny * jitter,
    });
  }
  pts.push({ x: to.x, y: to.y });

  ctx.save();
  ctx.globalAlpha = dimmed ? 0.2 : Math.min(1, 0.65 + beam.intensity * 0.35);
  ctx.lineJoin = "miter";
  ctx.lineCap = "round";

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
  };

  // Black comic ink outline
  tracePath();
  ctx.strokeStyle = "#05060a";
  ctx.lineWidth = 5.5 + clashIntensity * 3;
  ctx.stroke();

  // Neon core beam
  tracePath();
  ctx.strokeStyle = clashIntensity > 0.25 ? "#ffe600" : beam.color;
  ctx.lineWidth = 2.6 + clashIntensity * 2;
  ctx.stroke();

  // Inner bright filament
  tracePath();
  ctx.strokeStyle = "#ffffff";
  ctx.globalAlpha *= 0.65;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Traveling spark pulse along path
  if (!dimmed && !reducedMotion) {
    const progress = ((nowMs * (0.00055 + beam.intensity * 0.0004) + beam.seed * 0.13) % 1);
    const segFloat = progress * (pts.length - 1);
    const segIdx = Math.min(pts.length - 2, Math.floor(segFloat));
    const localT = segFloat - segIdx;
    const pA = pts[segIdx]!;
    const pB = pts[segIdx + 1]!;
    const px = pA.x + (pB.x - pA.x) * localT;
    const py = pA.y + (pB.y - pA.y) * localT;

    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(px, py, 4 + clashIntensity * 3, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = beam.color;
    ctx.stroke();
  }

  ctx.restore();
}

function drawStarburstCallout(ctx: CanvasRenderingContext2D, callout: RiotCallout, nowMs: number): void {
  const age = nowMs - callout.bornAt;
  if (age < 0 || age > callout.durationMs) return;
  const t = age / callout.durationMs;
  const popScale = t < 0.14 ? 0.55 + (t / 0.14) * 0.55 : 1.0 - t * 0.12;
  const alpha = t > 0.72 ? Math.max(0, 1 - (t - 0.72) / 0.28) : 1;

  ctx.save();
  ctx.translate(callout.x, callout.y - t * 14);
  ctx.rotate(callout.tiltRad);
  ctx.scale(callout.scale * popScale, callout.scale * popScale);
  ctx.globalAlpha = alpha;

  const spikes = 12;
  const outerR = 30;
  const innerR = 17;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const ang = (i / (spikes * 2)) * Math.PI * 2;
    const sx = Math.cos(ang) * r * 1.45;
    const sy = Math.sin(ang) * r * 0.85;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.closePath();
  ctx.fillStyle = callout.fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#07080d";
  ctx.stroke();

  // Slanted punch text
  ctx.font = "900 12px 'Anton', 'Space Grotesk', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#07080d";
  ctx.strokeText(callout.text, 0, 1);
  ctx.fillStyle = callout.color;
  ctx.fillText(callout.text, 0, 1);
  ctx.restore();
}

function drawAgentDiamond(
  ctx: CanvasRenderingContext2D,
  node: RiotNode,
  nowMs: number,
  hovered: boolean,
  reducedMotion: boolean,
): void {
  const pulse = node.active && !reducedMotion ? Math.sin(nowMs * 0.005 + node.x) * 3 : 0;
  const r = node.radius + (hovered ? 4 : 0);

  ctx.save();
  ctx.translate(node.x, node.y);

  // Outer aura
  if (node.active || hovered) {
    ctx.save();
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = hovered ? "#ffffff" : node.glowColor;
    ctx.globalAlpha = hovered ? 0.9 : 0.45;
    ctx.lineWidth = 2;
    ctx.strokeRect(-(r + 5 + pulse), -(r + 5 + pulse), (r + 5 + pulse) * 2, (r + 5 + pulse) * 2);
    ctx.restore();
  }

  // Main rotated diamond
  ctx.save();
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#111827";
  ctx.fillRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
  ctx.lineWidth = 3;
  ctx.strokeStyle = node.color;
  ctx.strokeRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
  ctx.restore();

  // Monogram initials inside diamond
  const monogram = node.label
    .split(/[\s/-]+/)
    .slice(0, 2)
    .map((p) => p[0] ?? "")
    .join("")
    .toUpperCase();
  ctx.font = "900 13px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f8fafc";
  ctx.fillText(monogram, 0, 1);

  // Slanted bottom label plate
  const label = truncateText(node.label, 14);
  ctx.font = "700 10px 'JetBrains Mono', monospace";
  const textW = Math.max(52, ctx.measureText(label).width + 12);
  ctx.fillStyle = "#090b10";
  ctx.strokeStyle = node.color;
  ctx.lineWidth = 1.5;
  ctx.fillRect(-textW / 2, r * 0.85, textW, 15);
  ctx.strokeRect(-textW / 2, r * 0.85, textW, 15);
  ctx.fillStyle = "#f8fafc";
  ctx.fillText(label, 0, r * 0.85 + 8);

  ctx.restore();
}

function drawSquadAvatar(
  ctx: CanvasRenderingContext2D,
  node: RiotNode,
  portrait: HTMLImageElement | undefined,
  hovered: boolean,
): void {
  const r = node.radius + (hovered ? 4 : 0);
  ctx.save();
  ctx.translate(node.x, node.y);

  // Dark ink drop circle + glow ring
  ctx.beginPath();
  ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
  ctx.fillStyle = "#07080d";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = hovered ? "#ffe600" : node.color;
  ctx.stroke();

  // Portrait clipped to circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(-r, -r, r * 2, r * 2);
  if (portrait && portrait.complete && portrait.naturalWidth > 0) {
    ctx.drawImage(portrait, -r, -r, r * 2, r * 2);
  } else {
    ctx.font = "900 12px monospace";
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.label.slice(0, 2).toUpperCase(), 0, 0);
  }
  ctx.restore();

  // Live indicator dot
  ctx.beginPath();
  ctx.arc(r * 0.72, -r * 0.72, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = node.active ? "#7cff4d" : "#fbbf24";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#07080d";
  ctx.stroke();

  // Bottom mini tag
  const tag = truncateText(node.label, 12);
  ctx.font = "700 9px 'JetBrains Mono', monospace";
  const tw = Math.max(42, ctx.measureText(tag).width + 10);
  ctx.fillStyle = "rgba(8, 10, 16, 0.92)";
  ctx.fillRect(-tw / 2, r + 3, tw, 13);
  ctx.strokeStyle = node.glowColor;
  ctx.lineWidth = 1;
  ctx.strokeRect(-tw / 2, r + 3, tw, 13);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f8fafc";
  ctx.fillText(tag, 0, r + 10);

  ctx.restore();
}

function drawWaveFolder(
  ctx: CanvasRenderingContext2D,
  node: RiotNode,
  hovered: boolean,
  stampImg?: HTMLImageElement | null,
): void {
  const w = 96;
  const h = 44;
  ctx.save();
  ctx.translate(node.x, node.y);
  if (hovered) ctx.scale(1.08, 1.08);

  // Comic ink shadow
  ctx.fillStyle = "#05060a";
  ctx.fillRect(-w / 2 + 4, -h / 2 + 4, w, h);

  // Folder top tab
  ctx.fillStyle = "#d97706";
  ctx.strokeStyle = "#05060a";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(-w / 2 + 34, -h / 2);
  ctx.lineTo(-w / 2 + 42, -h / 2 + 8);
  ctx.lineTo(w / 2, -h / 2 + 8);
  ctx.lineTo(w / 2, h / 2);
  ctx.lineTo(-w / 2, h / 2);
  ctx.closePath();
  ctx.fillStyle = hovered ? "#fde047" : "#f59e0b";
  ctx.fill();
  ctx.stroke();

  // Inner progress strip
  const pct = Math.max(0, Math.min(100, node.progressPct ?? 0));
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(-w / 2 + 6, h / 2 - 11, w - 12, 6);
  ctx.fillStyle = pct === 100 ? "#22c55e" : "#ffe600";
  ctx.fillRect(-w / 2 + 6, h / 2 - 11, ((w - 12) * pct) / 100, 6);

  // Wave text
  ctx.font = "800 10px 'JetBrains Mono', monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#05060a";
  ctx.fillText(truncateText(node.label, 14), -w / 2 + 6, -3);
  ctx.font = "700 9px 'JetBrains Mono', monospace";
  ctx.fillText(node.subtitle, -w / 2 + 6, 9);

  if (pct === 100 && stampImg && stampImg.complete && stampImg.naturalWidth > 0) {
    ctx.save();
    ctx.translate(w / 2 - 4, -h / 2 + 2);
    ctx.rotate(0.18);
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(stampImg, -14, -14, 28, 28);
    ctx.restore();
  }

  ctx.restore();
}

function drawBossOrb(
  ctx: CanvasRenderingContext2D,
  node: RiotNode,
  nowMs: number,
  hovered: boolean,
  reducedMotion: boolean,
  clashIntensity: number,
  bossImg?: HTMLImageElement | null,
): void {
  const shakeX = clashIntensity > 0 && !reducedMotion ? (Math.random() - 0.5) * 10 * clashIntensity : 0;
  const shakeY = clashIntensity > 0 && !reducedMotion ? (Math.random() - 0.5) * 10 * clashIntensity : 0;
  const breathe = !reducedMotion ? Math.sin(nowMs * 0.004) * 2.5 : 0;
  const r = node.radius + breathe + (hovered ? 4 : 0);

  ctx.save();
  ctx.translate(node.x + shakeX, node.y + shakeY);

  // Tilted orbital Saturn-style neon halo rings
  for (const tilt of [0.28, -0.24]) {
    ctx.save();
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.55, r * 0.42, 0, 0, Math.PI * 2);
    ctx.lineWidth = tilt > 0 ? 3 : 2;
    ctx.strokeStyle = tilt > 0 ? "#ffe600" : "#00f0ff";
    ctx.globalAlpha = 0.85;
    ctx.stroke();
    ctx.restore();
  }

  // Golden 3-point Boss Crown
  ctx.save();
  ctx.translate(0, -r - 2);
  ctx.beginPath();
  ctx.moveTo(-22, 6);
  ctx.lineTo(-26, -14);
  ctx.lineTo(-10, -4);
  ctx.lineTo(0, -19);
  ctx.lineTo(10, -4);
  ctx.lineTo(26, -14);
  ctx.lineTo(22, 6);
  ctx.closePath();
  ctx.fillStyle = "#ffe600";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#05060a";
  ctx.stroke();
  ctx.restore();

  // Boss orb dark core + hot magenta shell + optional canon sprite
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = clashIntensity > 0.35 ? "#5b0b2d" : "#180b26";
  ctx.fill();

  if (bossImg && bossImg.complete && bossImg.naturalWidth > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r - 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(bossImg, -r, -r, r * 2, r * 2);
    ctx.restore();
  } else {
    // Fierce triangular eyes fallback
    const eyePulse = !reducedMotion ? 1 + Math.sin(nowMs * 0.008) * 0.06 : 1;
    ctx.fillStyle = "#ffe600";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 8, -4);
      ctx.lineTo(side * 24 * eyePulse, -13 * eyePulse);
      ctx.lineTo(side * 21, -2);
      ctx.closePath();
      ctx.fill();
    }

    // Cheeky Boss grin fallback
    ctx.beginPath();
    ctx.moveTo(-14, 10);
    ctx.quadraticCurveTo(0, 26, 14, 10);
    ctx.closePath();
    ctx.fillStyle = "#ff2a85";
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = hovered ? "#ffe600" : "#ff2a85";
  ctx.stroke();

  // Boss HP Arc (remaining HP)
  const hpRatio = Math.max(0, Math.min(1, (node.progressPct ?? 100) / 100));
  if (hpRatio > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "#ffe600";
    ctx.stroke();
  }

  // Bottom slanted banner plate
  const banner = truncateText(node.label, 34);
  ctx.font = "900 11px 'JetBrains Mono', monospace";
  const bw = Math.max(138, ctx.measureText(banner).width + 18);
  ctx.fillStyle = "#ffe600";
  ctx.strokeStyle = "#05060a";
  ctx.lineWidth = 2.5;
  ctx.fillRect(-bw / 2, r + 11, bw, 20);
  ctx.strokeRect(-bw / 2, r + 11, bw, 20);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#05060a";
  ctx.fillText(banner, 0, r + 21);

  ctx.restore();
}

export function renderRiotFrame(ctx: CanvasRenderingContext2D, state: RiotRenderState): void {
  const { graph, nowMs } = state;
  const { width: w, height: h } = graph;

  ctx.save();
  drawCoverBackdrop(ctx, state.backdropImg, w, h, nowMs, state.camOn, state.reducedMotion);

  // Subtle halftone diagonal grid accent
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
  ctx.lineWidth = 1;
  const gridStep = 64;
  for (let gx = 0; gx < w; gx += gridStep) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  ctx.restore();

  // Camera pan/zoom transform for scene nodes & beams
  ctx.save();
  ctx.translate(w / 2 + state.panX, h / 2 + state.panY);
  ctx.scale(state.zoom, state.zoom);
  ctx.translate(-w / 2, -h / 2);

  const nodeMap = new Map<string, RiotNode>();
  for (const node of graph.nodes) nodeMap.set(node.id, node);

  // 1. Beams first (underneath nodes)
  for (const beam of graph.beams) {
    const from = nodeMap.get(beam.fromId);
    const to = nodeMap.get(beam.toId);
    if (!from || !to) continue;
    const dimmed =
      state.hoveredNodeId !== null &&
      beam.fromId !== state.hoveredNodeId &&
      beam.toId !== state.hoveredNodeId;
    drawLightningBeam(
      ctx,
      from,
      to,
      beam,
      nowMs,
      state.riotFx,
      state.reducedMotion,
      dimmed,
      state.clashIntensity,
    );
  }

  // 2. Nodes layered: waves -> agents -> squad -> boss
  const order: Record<RiotNode["kind"], number> = { wave: 0, agent: 1, squad: 2, boss: 3 };
  const sorted = [...graph.nodes].sort((a, b) => order[a.kind] - order[b.kind]);
  for (const node of sorted) {
    const hovered = node.id === state.hoveredNodeId;
    if (node.kind === "wave") {
      drawWaveFolder(ctx, node, hovered, state.stampImg);
    } else if (node.kind === "agent") {
      drawAgentDiamond(ctx, node, nowMs, hovered, state.reducedMotion);
    } else if (node.kind === "squad") {
      const portrait = node.portraitKey ? state.portraits[node.portraitKey] : undefined;
      drawSquadAvatar(ctx, node, portrait, hovered);
    } else {
      drawBossOrb(ctx, node, nowMs, hovered, state.reducedMotion, state.clashIntensity, state.bossImg);
    }
  }

  // 3. Starburst comic callouts on top
  for (const callout of state.callouts) {
    drawStarburstCallout(ctx, callout, nowMs);
  }

  ctx.restore();
  ctx.restore();
}
