#!/usr/bin/env node

// Fail-closed guard for canonical version claims in docs and API contracts.
// The runtime version is package.json; API_REFERENCE documents the protocol
// version separately, so the protocol line is pinned by contract version.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const failures = [];

function read(relativePath) {
  const absolutePath = resolve(root, relativePath);
  if (!existsSync(absolutePath)) {
    failures.push(`${relativePath}: required file is missing`);
    return "";
  }

  try {
    return readFileSync(absolutePath, "utf8");
  } catch (error) {
    failures.push(
      `${relativePath}: could not read file (${error instanceof Error ? error.message : String(error)})`,
    );
    return "";
  }
}

function readJson(relativePath) {
  const source = read(relativePath);
  if (!source) return {};

  try {
    return JSON.parse(source);
  } catch (error) {
    failures.push(
      `${relativePath}: invalid JSON (${error instanceof Error ? error.message : String(error)})`,
    );
    return {};
  }
}

function expectContains(relativePath, expected, label) {
  if (!read(relativePath).includes(expected)) {
    failures.push(`${relativePath}: missing ${label} ${JSON.stringify(expected)}`);
  }
}

function expectAbsent(relativePath, pattern, label) {
  if (pattern.test(read(relativePath))) {
    failures.push(`${relativePath}: found stale ${label}`);
  }
}

const pkg = readJson("package.json");
const version = typeof pkg.version === "string" ? pkg.version : "";
if (!version) failures.push("package.json: missing string version");
const apiReferenceVersion = "1.1";

expectContains("README.md", `release-v${version}-`, "current release badge");
expectContains("README.md", "tests-", "tests badge");

const readmeSource = read("README.md");
const releaseBadgeVersions = [
  ...readmeSource.matchAll(
    /img\.shields\.io\/badge\/release-v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)-[0-9A-Fa-f]{6}\?/g,
  ),
].map((match) => match[1]);
if (
  releaseBadgeVersions.length !== 1 ||
  releaseBadgeVersions[0] !== version
) {
  failures.push(
    `README.md: release badge versions must contain exactly ${JSON.stringify(version)}, found ${JSON.stringify(releaseBadgeVersions)}`,
  );
}
expectAbsent("README.md", /tests-\d+(?:%20|\s)passing/, "test count badge");

expectContains(
  "docs/api/API_REFERENCE.md",
  `**Protocol Version:** \`${apiReferenceVersion}\` · **Service Version:** \`${version}\``,
  "current API version header",
);
expectContains(
  "docs/api/API_REFERENCE.md",
  `version: "${version}"`,
  "current healthz example",
);
expectContains("docs/api/openapi.yaml", `  version: ${version}`, "current OpenAPI info version");
expectContains("docs/deployment/DOCKER.md", `"version":"${version}"`, "current healthz example");
expectContains(
  "docs/deployment/CICD.md",
  "Vitest suites configured in `test/vitest.config.ts`",
  "stable test-count wording",
);

function toolNames(relativePath, exportName) {
  const source = read(relativePath);
  if (!source) return new Set();

  const exportIndex = source.indexOf(`export const ${exportName}`);
  if (exportIndex < 0) {
    failures.push(`${relativePath}: missing exported MCP registry ${exportName}`);
    return new Set();
  }

  const arrayStart = source.indexOf("[", exportIndex);
  const arrayEnd = source.indexOf("\n];", arrayStart);
  if (arrayStart < 0 || arrayEnd < 0) {
    failures.push(`${relativePath}: could not locate MCP registry array ${exportName}`);
    return new Set();
  }

  const registry = source.slice(arrayStart, arrayEnd);
  const names = new Set();
  let braceDepth = 0;
  let objectStart = -1;
  let quote = null;
  let escaped = false;

  for (let index = 0; index < registry.length; index += 1) {
    const char = registry[index];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }

    if (char === "{") {
      if (braceDepth === 0) objectStart = index;
      braceDepth += 1;
      continue;
    }

    if (char === "}" && braceDepth > 0) {
      braceDepth -= 1;
      if (braceDepth === 0 && objectStart >= 0) {
        const objectSource = registry.slice(objectStart, index + 1);
        const directName = objectSource.match(
          /^\s*\{\s*name\s*:\s*["']([A-Za-z0-9_-]+)["']/,
        );
        if (directName) names.add(directName[1]);
        objectStart = -1;
      }
    }
  }

  if (names.size === 0) {
    failures.push(`${relativePath}: no MCP tool name declarations found in ${exportName}`);
  }
  return names;
}

const planTools = toolNames("src/mcp/tools.ts", "MCP_TOOLS");
const swarmTools = toolNames("src/mcp/swarm-tools.ts", "SWARM_MCP_TOOLS");
const meshTools = toolNames("src/mcp/mesh-tools.ts", "MESH_MCP_TOOLS");
const magpieTools = toolNames("src/mcp/magpie-tools.ts", "MAGPIE_MCP_TOOLS");
const allTools = new Set([
  ...planTools,
  ...swarmTools,
  ...meshTools,
  ...magpieTools,
]);

expectContains("README.md", `## 🔌 MCP Server (${allTools.size} tools)`, "current MCP tool count");
expectContains(
  "README.md",
  `✅ ${allTools.size} tool (${planTools.size} plan + ${swarmTools.size} swarm + ${meshTools.size} mesh + ${magpieTools.size} Magpie)`,
  "current MCP tool breakdown",
);
expectContains("README.md", `| **Plan** (${planTools.size}) |`, "Plan MCP tool count");
expectContains("README.md", `| **Swarm** (${swarmTools.size}) |`, "Swarm MCP tool count");
expectContains("README.md", `| **Mesh** (${meshTools.size}) |`, "Mesh MCP tool count");
expectContains("README.md", `| **Magpie** (${magpieTools.size}) |`, "Magpie MCP tool count");

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL ${failure}`);
  }
  console.error(`\n${failures.length} documentation contract violation(s) found.`);
  process.exit(1);
}

console.log(
  `PASS documentation contracts agree on service version ${version}, protocol version ${apiReferenceVersion}, and ${allTools.size} MCP tools.`,
);
