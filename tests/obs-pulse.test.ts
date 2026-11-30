import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const source = readFileSync(join(root, "ui/src/components/ChangePulse.tsx"), "utf8");
const styles = readFileSync(join(root, "ui/src/styles/change-pulse.css"), "utf8");

describe("ChangePulse and SkeletonRows", () => {
  it("exports both primitives", () => {
    expect(source).toContain("export function ChangePulse");
    expect(source).toContain("export function SkeletonRows");
  });

  it("accepts a changed boolean and exposes it as a data attribute", () => {
    expect(source).toContain("readonly changed: boolean");
    expect(source).toContain('data-changed={changed ? "true" : "false"}');
    expect(source).toContain('data-pulse={changed ? "on" : "off"}');
  });

  it("marks the skeleton as busy", () => {
    expect(source).toContain('aria-busy="true"');
    expect(source).toContain("obs-skeleton-row");
  });

  it("declares the pulse keyframes and disables them for reduced motion", () => {
    expect(styles).toContain("@keyframes obs-pulse-once");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
