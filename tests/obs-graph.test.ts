import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { uiSource } from "./obs-source.js";

const root = join(import.meta.dirname, "..");
// The map was split into workgraph-map/*; assert the contract over the whole UI
// so further extraction cannot break this test without breaking the behaviour.
const source = uiSource();
const styles = readFileSync(join(root, "ui/src/styles/workgraph.css"), "utf8");

describe("WorkGraphMap viewport", () => {
  it("registers a non-passive wheel listener that changes the zoom scale", () => {
    expect(source).toContain('addEventListener("wheel"');
    expect(source).toContain("passive: false");
    expect(source).toContain("setZoom");
    expect(source).toContain("Math.min(2.5, Math.max(0.5");
  });

  it("pans with pointer drag", () => {
    expect(source).toContain("handlePointerDown");
    expect(source).toContain("handlePointerMove");
    expect(source).toContain("setOrigin");
  });

  it("applies the transform to a single group", () => {
    expect(source).toMatch(/translate\(\$\{origin\.x\} \$\{origin\.y\}\) scale\(\$\{zoom\}\)/);
  });

  it("tags critical edges and declares the flow animation", () => {
    expect(source).toMatch(/className=\{(isCritical|critical) \? "obs-critical-path" : undefined\}/);
    expect(styles).toContain(".obs-critical-path");
    expect(styles).toContain("@keyframes obs-critical-flow");
  });

  it("imports its stylesheet", () => {
    expect(source).toContain('import "../styles/workgraph.css"');
  });
});
