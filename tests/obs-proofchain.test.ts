import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { uiSource } from "./obs-source.js";

const root = join(import.meta.dirname, "..");
// View, table and freshness bookkeeping were split across three modules, so the
// contract is asserted over the whole UI rather than one named file.
const source = uiSource();
const styles = readFileSync(join(root, "ui/src/styles/proof-chain.css"), "utf8");

describe("proof chain seals", () => {
  it("marks every proof row with its sealed state", () => {
    expect(source).toContain("data-sealed={proof.envelopeSha256");
  });

  it("marks first-seen proofs as fresh", () => {
    expect(source).toContain("data-fresh=");
    expect(source).toContain("freshProofKeys");
    expect(source).toContain("seenProofsRef");
  });

  it("declares the seal animation and keeps reduced motion working", () => {
    expect(styles).toContain("@keyframes obs-link-seal");
    expect(styles).toContain("data-fresh='true'");
    expect(styles).toContain("prefers-reduced-motion");
  });
});
