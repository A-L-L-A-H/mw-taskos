#!/usr/bin/env node
/**
 * Sync and verify the canonical repo skill bundle under `skill/`.
 *
 * Defaults to read-only check behavior and refuses writes outside the repository
 * unless both `--write` and `--allow-outside-repo` are explicitly provided.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const skillRoot = join(repoRoot, "skill");

const args = process.argv.slice(2);
const writeMode = args.includes("--write");
const checkExternal = args.includes("--check-external");
const allowOutside = args.includes("--allow-outside-repo");

function parseTargets(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--target" && argv[i + 1]) {
      out.push(resolve(repoRoot, argv[i + 1]));
      i++;
    }
  }
  return out;
}

function isInsideRepo(targetPath) {
  const rel = relative(repoRoot, resolve(targetPath));
  return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const entryPath = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(entryPath));
    else if (entry.isFile()) out.push(entryPath);
  }
  return out;
}

function findDuplicateHeadings(filePath) {
  const seen = new Map();
  const duplicates = [];
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(#{1,6})\s+(.+)$/);
    if (!match) continue;
    const heading = `${match[1]} ${match[2].trim()}`;
    if (seen.has(heading)) {
      duplicates.push({ file: relative(repoRoot, filePath).replaceAll("\\", "/"), heading, firstLine: seen.get(heading), duplicateLine: i + 1 });
    } else {
      seen.set(heading, i + 1);
    }
  }
  return duplicates;
}

const LEGACY_PLAN_RE = /\b(empire-convergence-v4|sovereign-empire-v5|gambar-pertama)\b/g;

async function validateCanonicalBundle() {
  const errors = [];
  const required = [
    join(skillRoot, "SKILL.md"),
    join(skillRoot, "universal-swarm", "SKILL.md"),
    join(skillRoot, "mcp-manifest.json"),
  ];
  for (const file of required) {
    if (!existsSync(file) || readFileSync(file, "utf8").trim().length === 0) {
      errors.push(`missing or empty required file: ${relative(repoRoot, file).replaceAll("\\", "/")}`);
    }
  }

  for (const mdFile of [
    join(repoRoot, "AGENTS.md"),
    join(repoRoot, "README.md"),
    join(skillRoot, "SKILL.md"),
    join(skillRoot, "universal-swarm", "SKILL.md"),
  ]) {
    if (!existsSync(mdFile)) continue;
    for (const dup of findDuplicateHeadings(mdFile)) {
      errors.push(`duplicate heading ${dup.heading} in ${dup.file} (lines ${dup.firstLine} and ${dup.duplicateLine})`);
    }
    const content = readFileSync(mdFile, "utf8");
    const legacy = content.match(LEGACY_PLAN_RE);
    if (legacy) {
      errors.push(`hardcoded plan reference (${[...new Set(legacy)].join(", ")}) in ${relative(repoRoot, mdFile).replaceAll("\\", "/")}`);
    }
  }

  const manifestPath = join(skillRoot, "mcp-manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const manifestNames = [...(manifest.tools?.read ?? []), ...(manifest.tools?.write ?? [])].map((t) => t.name);
      if (new Set(manifestNames).size !== manifestNames.length) {
        errors.push("skill/mcp-manifest.json contains duplicate tool entries");
      }
      const distStdio = join(repoRoot, "dist", "mcp", "stdio-server.js");
      if (existsSync(distStdio)) {
        const mod = await import(pathToFileURL(distStdio).href);
        const liveNames = mod.listStdioMcpTools(true).map((t) => t.name).sort();
        const sortedManifest = [...manifestNames].sort();
        if (JSON.stringify(liveNames) !== JSON.stringify(sortedManifest)) {
          errors.push(`skill/mcp-manifest.json drift: expected ${liveNames.length} stdio tools, got ${sortedManifest.length}`);
        }
      }
    } catch (error) {
      errors.push(`invalid skill/mcp-manifest.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return errors;
}

const canonical = new Map(
  walk(skillRoot).map((filePath) => [relative(skillRoot, filePath).replaceAll("\\", "/"), readFileSync(filePath, "utf8")]),
);

const explicitTargets = parseTargets(args);
const externalDefaults = [
  join(homedir(), ".gemini", "config", "skills", "plan-taskos"),
];
const targets = explicitTargets.length > 0
  ? explicitTargets
  : (checkExternal || (writeMode && allowOutside) ? externalDefaults : []);

const drift = [];
for (const target of targets) {
  for (const [name, content] of canonical) {
    const destination = join(target, name);
    if (!existsSync(destination) || readFileSync(destination, "utf8") !== content) {
      drift.push(destination);
    }
  }
}

const bundleErrors = await validateCanonicalBundle();
const ok = bundleErrors.length === 0 && drift.length === 0;

if (writeMode) {
  if (targets.length === 0) {
    process.stderr.write("sync-skills: no in-repo --target specified; refusing to write outside repository without --allow-outside-repo\n");
    process.exit(1);
  }
  if (!allowOutside && targets.some((target) => !isInsideRepo(target))) {
    process.stderr.write("sync-skills: refusing to write outside repository without --allow-outside-repo\n");
    process.exit(1);
  }
  for (const target of targets) {
    for (const [name, content] of canonical) {
      const destination = join(target, name);
      if (!allowOutside && !isInsideRepo(destination)) continue;
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, content, "utf8");
    }
  }
}

const summary = {
  ok,
  mode: writeMode ? "write" : "check",
  repoRoot,
  canonicalFiles: [...canonical.keys()].sort(),
  targets,
  drift,
  errors: bundleErrors,
};

process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
process.exit(ok ? 0 : 1);
