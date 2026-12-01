#!/usr/bin/env node
/**
 * Generate SHA256SUMS.txt for compiled binaries in `.bin/`.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const binDir = join(repoRoot, ".bin");

if (!existsSync(binDir)) {
  console.error("checksums: .bin directory does not exist");
  process.exit(1);
}

const files = readdirSync(binDir)
  .filter((name) => name !== "SHA256SUMS.txt" && statSync(join(binDir, name)).isFile())
  .sort();

if (files.length === 0) {
  console.error("checksums: no binary files found inside .bin");
  process.exit(1);
}

const lines = files.map((name) => {
  const hash = createHash("sha256").update(readFileSync(join(binDir, name))).digest("hex");
  return `${hash}  ${name}`;
});

const outPath = join(binDir, "SHA256SUMS.txt");
writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
console.log(`checksums: wrote ${lines.length} entries to ${outPath}`);
