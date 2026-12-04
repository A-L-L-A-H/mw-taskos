#!/usr/bin/env node
/**
 * Synchronize the canonical package version into runtime source files.
 *
 * `package.json` is the authoritative package version for release-please.
 * This script emits an importable constant plus explicit literal substitutions
 * used by CLI, Observatory, and MCP surfaces that need a static value.
 *
 * Usage: node scripts/build/sync-version.mjs [--check]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");
const checkOnly = process.argv.includes("--check");

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const packageJsonPath = join(repoRoot, "package.json");
const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const version = typeof pkg.version === "string" ? pkg.version : "";
const match = SEMVER_RE.exec(version);
const prerelease = match?.[4]?.split(".") ?? [];
const validPrerelease = prerelease.every((id) =>
  !/^\d+$/.test(id) || /^(0|[1-9]\d*)$/.test(id)
);

if (!match || !validPrerelease) {
  process.stderr.write(`sync-version: invalid package version: ${JSON.stringify(pkg.version)}\n`);
  process.exit(1);
}

function renderVersionModule(value, lineEnding = "\n") {
  return [
    "/**",
    " * Canonical runtime package version for plan-taskos.",
    " *",
    " * Generated and maintained by scripts/build/sync-version.mjs from package.json.",
    " * Do not edit manually.",
    " */",
    `export const APP_VERSION = ${JSON.stringify(value)}; // x-release-please-version`,
    "",
    "/** Convenience alias for API surfaces that report a service version. */",
    "export const SERVICE_VERSION = APP_VERSION;",
    "",
  ].join(lineEnding);
}

function detectLineEnding(value) {
  return value.includes("\r\n") ? "\r\n" : "\n";
}

const targets = [
  {
    path: join(repoRoot, "src", "core", "version.ts"),
    render: (current) => renderVersionModule(version, detectLineEnding(current)),
  },
  {
    path: join(repoRoot, "src", "server", "observatory-routes-core.ts"),
    render: (current) =>
      /version:\s*(APP_VERSION|"[^"]+")/.test(current)
        ? current.replace(/version:\s*(APP_VERSION|"[^"]+")/, "version: APP_VERSION")
        : current.replace(/version:\s*"[^"]+"/, `version: ${JSON.stringify(version)}`),
  },
  {
    path: join(repoRoot, "src", "mcp", "stdio-server.ts"),
    render: (current) =>
      /serverInfo:\s*\{\s*name:\s*"plan-taskos",\s*version:\s*(APP_VERSION|"[^"]+")\s*\}/.test(current)
        ? current.replace(
            /(serverInfo:\s*\{\s*name:\s*"plan-taskos",\s*version:\s*)(APP_VERSION|"[^"]+")(\s*\})/,
            "$1APP_VERSION$3",
          )
        : current.replace(
            /serverInfo:\s*\{\s*name:\s*"plan-taskos",\s*version:\s*"[^"]+"\s*\}/,
            `serverInfo: { name: "plan-taskos", version: ${JSON.stringify(version)} }`,
          ),
  },
];

const diffs = [];
for (const target of targets) {
  const current = readFileSync(target.path, "utf8");
  const next = target.render(current);
  if (next === current) continue;
  diffs.push(target.path);
  if (!checkOnly) writeFileSync(target.path, next, "utf8");
}

if (checkOnly && diffs.length > 0) {
  process.stderr.write(`sync-version: stale files: ${diffs.join(", ")}\n`);
  process.exit(1);
}

process.stdout.write(`sync-version: ${version}\n`);
