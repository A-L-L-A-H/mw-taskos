#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();

function readJson(relativePath) {
  const absolutePath = resolve(root, relativePath);
  try {
    return JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch (error) {
    throw new Error(`release guard: unable to parse ${relativePath}: ${error.message}`);
  }
}

function isValidSemVer(value) {
  if (typeof value !== "string") return false;
  const match = value.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/);
  if (!match) return false;
  return (match[4]?.split(".") ?? []).every((id) =>
    !/^\d+$/.test(id) || /^(0|[1-9]\d*)$/.test(id)
  );
}

try {
  const pkg = readJson("package.json");
  if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) {
    throw new Error("release guard: package.json must contain a plain JSON object");
  }
  if (!isValidSemVer(pkg.version)) {
    throw new Error(`release guard: package.json contains invalid SemVer version ${JSON.stringify(pkg.version)}`);
  }

  const manifest = readJson(".release-please-manifest.json");
  if (manifest["."] !== pkg.version) {
    throw new Error(`release guard: manifest version ${JSON.stringify(manifest["."])} != package.json version ${JSON.stringify(pkg.version)}`);
  }

  const versionSource = readFileSync(resolve(root, "src/core/version.ts"), "utf8");
  const appVersionMatches = [...versionSource.matchAll(/export const APP_VERSION = ("[^"]+");/g)].map((match) => match[1]);
  if (appVersionMatches.length !== 1) {
    throw new Error(`release guard: src/core/version.ts must contain exactly one APP_VERSION constant`);
  }
  const appVersion = JSON.parse(appVersionMatches[0]);
  if (appVersion !== pkg.version) {
    throw new Error(`release guard: APP_VERSION ${JSON.stringify(appVersion)} != package.json version ${JSON.stringify(pkg.version)}`);
  }

  console.log(`release guard: all release versions agree on ${pkg.version}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
