import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, join, relative, resolve, sep } from "node:path";
import { sendJson } from "./observatory-http.js";

export interface DocEntry {
  path: string;
  title: string;
  category: string;
  sizeBytes: number;
}

function extractTitle(filePath: string, fallback: string): string {
  try {
    const content = readFileSync(filePath, "utf8");
    const firstHeading = /^#\s+(.+)$/m.exec(content);
    if (firstHeading?.[1]) return firstHeading[1].trim();
  } catch {
    // fallback to filename
  }
  return fallback;
}

function scanDocsDir(rootDir: string, currentDir: string, depth: number, out: DocEntry[]): void {
  if (depth > 3 || !existsSync(currentDir)) return;
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      scanDocsDir(rootDir, full, depth + 1, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      const rel = relative(rootDir, full).split(sep).join("/");
      const category = rel.includes("/") ? rel.split("/")[0]! : "general";
      let sizeBytes = 0;
      try {
        sizeBytes = statSync(full).size;
      } catch {
        sizeBytes = 0;
      }
      out.push({
        path: rel,
        title: extractTitle(full, basename(entry.name, ".md")),
        category,
        sizeBytes,
      });
    }
  }
}

const PRIORITY_DOCS = new Map<string, number>([
  ["TUNNEL_GUIDE.md", 0],
  ["INDEX.md", 1],
  ["CRAYON-STORY.md", 2],
]);

export function listRepoDocs(repoRoot: string): DocEntry[] {
  const docsRoot = resolve(repoRoot, "docs");
  const docs: DocEntry[] = [];
  scanDocsDir(docsRoot, docsRoot, 0, docs);
  docs.sort((a, b) => {
    const pa = PRIORITY_DOCS.get(a.path) ?? 99;
    const pb = PRIORITY_DOCS.get(b.path) ?? 99;
    if (pa !== pb) return pa - pb;
    return a.path.localeCompare(b.path);
  });
  return docs;
}

export function readRepoDocContent(repoRoot: string, relPath: string): { path: string; title: string; content: string } | null {
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("\\") || trimmed.includes("..")) {
    return null;
  }
  const docsRoot = resolve(repoRoot, "docs");
  const target = resolve(docsRoot, trimmed);
  if (!target.startsWith(`${docsRoot}${sep}`) && target !== docsRoot) {
    return null;
  }
  if (!target.toLowerCase().endsWith(".md") || !existsSync(target)) {
    return null;
  }
  const content = readFileSync(target, "utf8");
  const normalized = relative(docsRoot, target).split(sep).join("/");
  return {
    path: normalized,
    title: extractTitle(target, basename(target, ".md")),
    content,
  };
}

export function handleDocsList(res: ServerResponse, repoRoot: string): void {
  sendJson(res, 200, { ok: true, docs: listRepoDocs(repoRoot) });
}

export function handleDocsContent(res: ServerResponse, url: URL, repoRoot: string): void {
  const relPath = url.searchParams.get("path") ?? "";
  if (!relPath.trim()) {
    sendJson(res, 400, { ok: false, error: "PATH_REQUIRED" });
    return;
  }
  const doc = readRepoDocContent(repoRoot, relPath);
  if (!doc) {
    sendJson(res, 404, { ok: false, error: "DOC_NOT_FOUND", path: relPath });
    return;
  }
  sendJson(res, 200, { ok: true, ...doc });
}
