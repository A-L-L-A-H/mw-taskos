import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const verifyAllPath = resolve(repoRoot, "scripts/ci/verify-all.mjs");
const verifyAll = readFileSync(verifyAllPath, "utf8");
const inv004Path = resolve(repoRoot, "scripts/ci/check-inv-004.mjs");
const adaptersDir = resolve(repoRoot, "src/adapters");

function collectTypeScriptFiles(dir: string): string[] {
  const results: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTypeScriptFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("INV-004 architecture boundary gate", () => {
  it("registers check-inv-004 in the verify:all contract", () => {
    expect(verifyAll).toContain('"check-inv-004"');
    expect(verifyAll).toContain('"scripts/ci/check-inv-004.mjs"');
  });

  it("keeps the gate positioned after the other CI contract checks", () => {
    const docContractsIndex = verifyAll.indexOf('"check-doc-contracts"');
    const inv004Index = verifyAll.indexOf('"check-inv-004"');
    expect(docContractsIndex).toBeGreaterThanOrEqual(0);
    expect(inv004Index).toBeGreaterThan(docContractsIndex);
  });

  it("passes on the current tree (no ORM imports under src/adapters)", () => {
    const output = execFileSync("node", [inv004Path], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(output).toContain("INV-004 boundary held");
    expect(output).toContain("0 ORM imports");
  });

  it("finds adapter files to scan", () => {
    expect(collectTypeScriptFiles(adaptersDir).length).toBeGreaterThan(0);
  });

  it("names the zero-import pattern the adapters are expected to follow", () => {
    const source = readFileSync(inv004Path, "utf8");
    expect(source).toContain("@moonwitness/orm");
    expect(source).toContain("src/adapters");
  });
});
