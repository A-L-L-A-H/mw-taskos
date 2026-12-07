import type { FlowLeaseTether, WorldPoint } from "./types.js";

export interface PacketPulseSample {
  readonly x: number;
  readonly y: number;
  readonly t: number;
  readonly radius: number;
  readonly alpha: number;
}

/**
 * Evaluate a cubic Bezier curve at parameter t in [0, 1].
 */
export function evalCubicBezier(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x3: number,
  y3: number,
  t: number
): WorldPoint {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * x0 + 3 * uu * t * cx1 + 3 * u * tt * cx2 + ttt * x3,
    y: uuu * y0 + 3 * uu * t * cy1 + 3 * u * tt * cy2 + ttt * y3,
  };
}

/**
 * Sample animated packet pulses travelling along an active lease tether.
 * Returns empty array for non-working tethers, or a static single midpoint pulse
 * when `reducedMotion` is enabled.
 */
export function sampleTetherPulses(
  tether: FlowLeaseTether,
  elapsedSec: number,
  reducedMotion: boolean,
  pulseCount = 3
): PacketPulseSample[] {
  if (tether.liveness !== "working") return [];

  if (reducedMotion) {
    const pt = evalCubicBezier(
      tether.fromX,
      tether.fromY,
      tether.ctrl1X,
      tether.ctrl1Y,
      tether.ctrl2X,
      tether.ctrl2Y,
      tether.toX,
      tether.toY,
      0.5
    );
    return [{ x: pt.x, y: pt.y, t: 0.5, radius: 4, alpha: 220 }];
  }

  const samples: PacketPulseSample[] = [];
  const count = Math.max(1, pulseCount);
  const speed = 0.42; // full tether traversals per second
  for (let i = 0; i < count; i += 1) {
    const t = ((elapsedSec * speed + i / count) % 1 + 1) % 1;
    const pt = evalCubicBezier(
      tether.fromX,
      tether.fromY,
      tether.ctrl1X,
      tether.ctrl1Y,
      tether.ctrl2X,
      tether.ctrl2Y,
      tether.toX,
      tether.toY,
      t
    );
    const fade = Math.sin(t * Math.PI);
    samples.push({
      x: pt.x,
      y: pt.y,
      t,
      radius: 3 + fade * 2,
      alpha: Math.round(90 + fade * 165),
    });
  }
  return samples;
}

/**
 * Generate ECG flatline trace points for dead/crashed/zombie agent indicators.
 */
export function buildEcgFlatlinePoints(
  centerX: number,
  centerY: number,
  width: number
): WorldPoint[] {
  const half = width / 2;
  const x0 = centerX - half;
  const y = centerY;
  return [
    { x: x0, y },
    { x: x0 + width * 0.22, y },
    { x: x0 + width * 0.30, y: y - 5 },
    { x: x0 + width * 0.36, y: y + 4 },
    { x: x0 + width * 0.42, y },
    { x: x0 + width, y },
  ];
}
