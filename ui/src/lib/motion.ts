/**
 * Shared motion vocabulary for the Observatory UI.
 *
 * Every animated surface reads its duration from here so the whole product
 * breathes at the same tempo, and so reduced-motion users get instant state
 * changes without a per-component override.
 */

export type MotionToken = "micro" | "standard" | "emphasis";

const DURATIONS: Record<MotionToken, number> = {
  micro: 120,
  standard: 240,
  emphasis: 480,
};

export function durationFor(token: MotionToken): number {
  return DURATIONS[token];
}

export function prefersReducedMotion(): boolean {
  const m = (globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia;
  if (typeof m !== "function") {
    return false;
  }
  try {
    return m("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Linear interpolation with a clamped progress value, so a late frame can
 * never overshoot the target.
 */
export function tweenValue(from: number, to: number, progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  return from + (to - from) * clamped;
}
