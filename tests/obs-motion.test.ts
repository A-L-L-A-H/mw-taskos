import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { durationFor, tweenValue } from "../ui/src/lib/motion.js";

const root = join(import.meta.dirname, "..");

describe("motion tokens", () => {
  it("maps each token to its millisecond duration", () => {
    expect(durationFor("micro")).toBe(120);
    expect(durationFor("standard")).toBe(240);
    expect(durationFor("emphasis")).toBe(480);
  });

  it("interpolates and clamps progress", () => {
    expect(tweenValue(0, 10, 0.5)).toBe(5);
    expect(tweenValue(0, 10, 0)).toBe(0);
    expect(tweenValue(0, 10, 1)).toBe(10);
    expect(tweenValue(0, 10, 2)).toBe(10);
    expect(tweenValue(0, 10, -3)).toBe(0);
  });

  it("declares the micro token in the stylesheet", () => {
    const css = readFileSync(join(root, "ui/src/styles/motion.css"), "utf8");
    expect(css).toContain("--obs-motion-micro: 120ms");
    expect(css).toContain("--obs-motion-standard: 240ms");
    expect(css).toContain("--obs-motion-emphasis: 480ms");
    expect(css).toContain("prefers-reduced-motion");
  });
});
