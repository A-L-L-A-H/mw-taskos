#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const distDir = join(repoRoot, "ui", "dist");
const targetFile = join(repoRoot, "src", "server", "generated", "embedded-ui.ts");
const removalsFile = join(repoRoot, "scripts", "build", "embedded-ui-removals.json");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

function collectFiles(dir, prefix = "") {
  if (!existsSync(dir)) return [];
  const entries = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = `${prefix}/${name}`;
    if (statSync(full).isDirectory()) {
      entries.push(...collectFiles(full, rel));
    } else {
      const mime = MIME_MAP[extname(name).toLowerCase()] ?? "application/octet-stream";
      entries.push([rel, { mime, base64: readFileSync(full).toString("base64") }]);
    }
  }
  return entries;
}

function allowedRemovals(file) {
  if (!existsSync(file)) return new Set();
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(manifest.allowedRemovedRoutes)) {
    throw new Error(`${file}: allowedRemovedRoutes must be an array`);
  }
  if (manifest.allowedRemovedRoutes.some((route) => typeof route !== "string")) {
    throw new Error(`${file}: allowedRemovedRoutes must contain only strings`);
  }
  return new Set(manifest.allowedRemovedRoutes);
}

function embeddedRoutes(file) {
  if (!existsSync(file)) return [];
  const routes = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^ {2}"([^"]+)": \{ mime:/.exec(line);
    if (match) routes.push(match[1]);
  }
  return routes;
}

const CHUNK = 96;

function chunkBase64(value) {
  const parts = [];
  for (let i = 0; i < value.length; i += CHUNK) {
    parts.push(value.slice(i, i + CHUNK));
  }
  return parts;
}

const files = collectFiles(distDir);

// CI checks out this repo without `ui/dist` (and without `ui/node_modules`,
// because the design system is a sibling local repo). Never overwrite good
// committed embedded assets with an empty object in that situation.
if (files.length === 0) {
  console.warn("sync-ui: ui/dist is empty; keeping existing embedded-ui.ts");
  process.exit(0);
}

// Guard regresi: build lokal yang tidak lengkap (mis. ui/dist hanya berisi 60
// file sementara bundle ter-commit 94 route) tidak boleh menimpa bundle yang
// lebih lengkap. Hanya penurunan jumlah route yang diblokir; pertumbuhan dan
// jumlah sama tetap ditulis normal.
const allowShrink =
  process.env.TASKOS_SYNC_UI_ALLOW_SHRINK === "1" ||
  process.argv.includes("--allow-shrink");

const existingRoutes = embeddedRoutes(targetFile);
const nextRoutes = files.map(([route]) => route);
const missing = existingRoutes.filter((route) => !nextRoutes.includes(route));
const allowed = allowedRemovals(removalsFile);
const unexpected = missing.filter((route) => !allowed.has(route));

if (existingRoutes.length > nextRoutes.length) {
  const preview = unexpected.slice(0, 10).map((route) => `  - ${route}`).join("\n");
  const detail =
    `sync-ui: embedded UI would shrink ${existingRoutes.length} -> ${nextRoutes.length} routes ` +
    `(${missing.length} missing, ${unexpected.length} not allowlisted):\n${preview}` +
    (unexpected.length > 10 ? `\n  ... and ${unexpected.length - 10} more` : "");

  if (unexpected.length > 0 && !allowShrink) {
    console.error(
      `${detail}\n` +
        "Rebuild the complete UI first (design-system sibling repo must be built):\n" +
        "  bun run --cwd ui build\n" +
        "Override only if the reduction is intentional:\n" +
        "  TASKOS_SYNC_UI_ALLOW_SHRINK=1 bun run build   (or: node scripts/build/sync-ui.mjs --allow-shrink)",
    );
    process.exit(1);
  }
  console.warn(
    `${detail}\nContinuing because ${unexpected.length === 0 ? "every removed route is explicitly allowlisted" : "shrink was explicitly allowed"}.`,
  );
}

const rows = files.map(([route, data]) => {
  const mime = JSON.stringify(data.mime);
  const chunks = chunkBase64(data.base64);
  if (chunks.length <= 1) {
    return `  ${JSON.stringify(route)}: { mime: ${mime}, base64: ${JSON.stringify(data.base64)} },`;
  }
  const lines = [`  ${JSON.stringify(route)}: { mime: ${mime}, base64: [`];
  for (const chunk of chunks) lines.push(`    ${JSON.stringify(chunk)},`);
  lines.push("  ].join(\"\") },");
  // Keep one entry as one string: joining entries with ",\n" would append a
  // comma to every internal chunk line and emit invalid `,,` / `[,` syntax.
  return lines.join("\n");
});
const content = [
  "// Auto-generated by scripts/sync-ui.mjs — do not edit manually.",
  "export interface EmbeddedUiAsset { readonly mime: string; readonly base64: string; }",
  "export const EMBEDDED_UI_ASSETS: Readonly<Record<string, EmbeddedUiAsset>> = {",
  rows.join("\n"),
  "};",
  "",
].join("\n");

writeFileSync(targetFile, content, "utf8");
