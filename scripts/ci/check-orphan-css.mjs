#!/usr/bin/env node
// check-orphan-css.mjs — Guard against orphan stylesheets in the Observatory UI
// Exits 0 if all required CSS classes are present in the shipped UI assets.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const REQUIRED_CLASSES = ["riot-stage-root", "riot-canvas"];
const UI_DIST = resolve(process.cwd(), "ui", "dist", "assets");
const EMBEDDED_UI = resolve(process.cwd(), "src", "server", "generated", "embedded-ui.ts");

function cssFromDirectory(directory) {
  return readdirSync(directory)
    .filter((name) => name.toLowerCase().endsWith(".css"))
    .map((name) => readFileSync(join(directory, name), "utf8"));
}

function cssFromEmbeddedAssets(path) {
  const source = readFileSync(path, "utf8");
  const assetPattern =
    /"(\/assets\/[^"]+\.css)":\s*\{\s*mime:\s*"text\/css[^"]*",\s*base64:\s*(\[([\s\S]*?)\]\.join\(""\)|"([^"]*)")/g;
  const stylesheets = [];
  for (const match of source.matchAll(assetPattern)) {
    const base64Payload = match[3] ?? match[4] ?? "";
    const base64 = [...base64Payload.matchAll(/"([^"]*)"/g)]
      .map((chunk) => chunk[1])
      .join("");
    if (base64) stylesheets.push(Buffer.from(base64, "base64").toString("utf8"));
  }
  return stylesheets;
}

function readStylesheets() {
  if (existsSync(UI_DIST)) {
    const localStylesheets = cssFromDirectory(UI_DIST);
    if (localStylesheets.length > 0) return { source: UI_DIST, stylesheets: localStylesheets };
  }

  if (existsSync(EMBEDDED_UI)) {
    const embeddedStylesheets = cssFromEmbeddedAssets(EMBEDDED_UI);
    if (embeddedStylesheets.length > 0) {
      return { source: EMBEDDED_UI, stylesheets: embeddedStylesheets };
    }
  }

  throw new Error(`no CSS found in ${UI_DIST} or ${EMBEDDED_UI}`);
}

function main() {
  try {
    const { source, stylesheets } = readStylesheets();
    if (stylesheets.length === 0) {
      console.error("❌ No CSS stylesheets found");
      process.exit(1);
    }

    let allPassed = true;
    for (const cls of REQUIRED_CLASSES) {
      if (stylesheets.some((css) => css.includes(cls))) {
        console.log(`✅ Found "${cls}" in ${source}`);
      } else {
        console.error(`❌ REQUIRED CLASS MISSING: "${cls}" not found in any CSS asset`);
        allPassed = false;
      }
    }

    if (!allPassed) {
      console.error("\n💡 Fix: Ensure the Observatory CSS includes Riot canvas styles and rebuild with `bun run ui:build`");
      process.exit(1);
    }

    console.log("\n✅ All required CSS classes present in build output");
  } catch (error) {
    console.error(`❌ Check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
