import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();
const CANONICAL_VERSION = (
  JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string }
).version;
const SCHEMA_VERSION = "1.0.0";

function readFrom(root: string, relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

function writeTo(root: string, relativePath: string, content: string): void {
  writeFileSync(join(root, relativePath), content, "utf8");
}

function runNodeScript(root: string, relativePath: string, args: string[] = []) {
  const result = spawnSync(process.execPath, [join(root, relativePath), ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

function read(relativePath: string): string {
  return readFrom(repoRoot, relativePath);
}

function toCrLf(value: string): string {
  return value.replace(/\r\n/g, "\n").split("\n").join("\r\n");
}

type ReleasePleaseExtraFile =
  | { type: "generic" | "yaml"; path: string; jsonpath?: string }
  | string;

describe("canonical version consistency", () => {
  it("hardens commit-header range resolution in CI", () => {
    const ciWorkflow = read(".github/workflows/ci.yml");
    expect(ciWorkflow).toContain("git fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main");
    expect(ciWorkflow).toContain("git log \"$range\" --format=%s > \"$subjects_file\"");
    expect(ciWorkflow).not.toContain("done < <(git log \"$range\"");
  });

  it("uses a valid SemVer package version and enforces the release guard", () => {
    const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
    const validSemVer = (value: string) => {
      const match = value.match(semver);
      const prerelease = match?.[4]?.split(".") ?? [];
      return Boolean(match) && prerelease.every((id) =>
        !/^\d+$/.test(id) || /^(0|[1-9]\d*)$/.test(id)
      );
    };
    expect(validSemVer(CANONICAL_VERSION)).toBe(true);
    expect(validSemVer("01.2.3")).toBe(false);
    expect(validSemVer("1.2.3-alpha..1")).toBe(false);
    expect(validSemVer("1.2.3+foo..bar")).toBe(false);
    expect(validSemVer("1.2.3-01")).toBe(false);

    const releaseWorkflow = read(".github/workflows/release.yml");
    expect(releaseWorkflow).toContain("check-release-state.mjs");
    expect(read("scripts/ci/check-release-state.mjs")).toContain("plain JSON object");
    expect(read("scripts/ci/check-release-state.mjs")).toContain("invalid SemVer version");
  });

  it(`keeps package.json, release manifest, and release-please config aligned on ${CANONICAL_VERSION}`, () => {
    const pkg = JSON.parse(read("package.json")) as { version: string };
    const manifest = JSON.parse(read(".release-please-manifest.json")) as Record<string, string>;
    const releaseConfig = JSON.parse(read("release-please-config.json")) as {
      "include-component-in-tag"?: boolean;
      packages?: Record<string, {
        "release-type"?: string;
        "version-file"?: string;
        "extra-files"?: ReleasePleaseExtraFile[];
      }>;
    };

    expect(pkg.version).toBe(CANONICAL_VERSION);
    expect(manifest["."]).toBe(CANONICAL_VERSION);
    expect(releaseConfig["include-component-in-tag"]).toBe(false);
    const pkgConfig = releaseConfig.packages?.["."];
    expect(pkgConfig?.["release-type"]).toBe("node");
    expect(pkgConfig?.["version-file"]).toBeUndefined();
    expect(pkgConfig?.["extra-files"]?.some((entry) => (typeof entry === "string" ? entry : entry.path) === "src/core/version.ts")).toBe(true);
  });

  it("exposes one canonical runtime version constant", async () => {
    const module = await import("../src/core/version.js");
    expect(module.APP_VERSION).toBe(CANONICAL_VERSION);
    expect(module.SERVICE_VERSION).toBe(CANONICAL_VERSION);

    const source = read("src/core/version.ts");
    expect(source.match(/export const APP_VERSION/g)).toHaveLength(1);
  });

  it("keeps generated runtime version files in sync under LF and CRLF checkouts", () => {
    const scriptPath = "scripts/build/sync-version.mjs";
    const targetPaths = [
      "src/core/version.ts",
      "src/server/observatory-routes-core.ts",
      "src/mcp/stdio-server.ts",
    ];
    const scratchRoot = mkdtempSync(join(tmpdir(), "plan-taskos-version-"));

    const crLfScriptPath = `${scriptPath}.tmp.mjs`;

    try {
      for (const path of [scriptPath, "package.json", ...targetPaths]) {
        mkdirSync(dirname(join(scratchRoot, path)), { recursive: true });
        writeTo(scratchRoot, path, read(path));
      }

      for (const path of [scriptPath, ...targetPaths]) {
        writeTo(scratchRoot, path, toCrLf(readFrom(scratchRoot, path)));
      }

      writeTo(scratchRoot, crLfScriptPath, toCrLf(read(scriptPath)));

      expect(runNodeScript(scratchRoot, crLfScriptPath, ["--check"]).status).toBe(0);
      expect(runNodeScript(scratchRoot, crLfScriptPath).status).toBe(0);
      for (const path of targetPaths) {
        expect(readFrom(scratchRoot, path)).toBe(toCrLf(read(path)));
      }
    } finally {
      rmSync(scratchRoot, { recursive: true, force: true });
    }
  });

  it("updates generated version outputs when package.json changes in a scratch fixture", () => {
    const scriptPath = "scripts/build/sync-version.mjs";
    const targetPaths = [
      "src/core/version.ts",
      "src/server/observatory-routes-core.ts",
      "src/mcp/stdio-server.ts",
    ];
    const scratchVersion = "9.8.7";
    const scratchRoot = mkdtempSync(join(tmpdir(), "plan-taskos-version-bump-"));

    try {
      for (const path of [scriptPath, "package.json", ...targetPaths]) {
        mkdirSync(dirname(join(scratchRoot, path)), { recursive: true });
        writeTo(scratchRoot, path, read(path));
      }

      const pkg = JSON.parse(readFrom(scratchRoot, "package.json")) as { version: string };
      writeTo(scratchRoot, "package.json", JSON.stringify({ ...pkg, version: scratchVersion }, null, 2) + "\n");

      const checkBefore = runNodeScript(scratchRoot, scriptPath, ["--check"]);
      expect(checkBefore.status).toBe(1);
      expect(checkBefore.stderr).toContain("stale files:");

      const sync = runNodeScript(scratchRoot, scriptPath);
      expect(sync.status).toBe(0);
      expect(sync.stdout).toContain(`sync-version: ${scratchVersion}`);
      expect(runNodeScript(scratchRoot, scriptPath, ["--check"]).status).toBe(0);

      expect(readFrom(scratchRoot, "src/core/version.ts")).toContain(
        `export const APP_VERSION = ${JSON.stringify(scratchVersion)};`,
      );
      expect(readFrom(scratchRoot, "src/core/version.ts")).toContain("export const SERVICE_VERSION = APP_VERSION;");
      expect(readFrom(scratchRoot, "src/server/observatory-routes-core.ts")).toContain("version: APP_VERSION");
      expect(readFrom(scratchRoot, "src/mcp/stdio-server.ts")).toContain(
        'serverInfo: { name: "plan-taskos", version: APP_VERSION }',
      );
    } finally {
      rmSync(scratchRoot, { recursive: true, force: true });
    }
  });

  it(`reports ${CANONICAL_VERSION} from healthz and MCP initialize`, async () => {
    const { handleHealth } = await import("../src/server/observatory-routes-core.js");
    const { createServer } = await import("node:http");

    let healthBody = "";
    const server = createServer((_req, res) => {
      handleHealth(res, { repoRoot } as Parameters<typeof handleHealth>[1]);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("missing test server port");
      healthBody = await new Promise<string>((resolve, reject) => {
        import("node:http").then(({ get }) => {
          get(`http://127.0.0.1:${address.port}/healthz`, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          }).on("error", reject);
        }, reject);
      });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }

    expect(JSON.parse(healthBody).version).toBe(CANONICAL_VERSION);

    const mcpSource = read("src/mcp/stdio-server.ts");
    expect(mcpSource).toContain('serverInfo: { name: "plan-taskos", version: APP_VERSION }');
  });

  it(`reports ${CANONICAL_VERSION} from the CLI version flag`, () => {
    const cliSource = read("src/cli.ts");
    expect(cliSource).toContain("process.stdout.write(`@moonwitness/plan-taskos ${APP_VERSION}\\n`)");
    expect(cliSource).not.toContain("@moonwitness/plan-taskos 1.0.0");
  });

  it("keeps docs and API contracts aligned with the canonical version", () => {
    const readme = read("README.md");
    expect(readme).toContain(`release-v${CANONICAL_VERSION}-`);
    const releaseBadgeVersions = [
      ...readme.matchAll(
        /img\.shields\.io\/badge\/release-v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)-[0-9A-Fa-f]{6}\?/g,
      ),
    ].map((match) => match[1]);
    expect(releaseBadgeVersions).toEqual([CANONICAL_VERSION]);

    const apiReference = read("docs/api/API_REFERENCE.md");
    expect(apiReference).toContain(
      `**Protocol Version:** \`1.1\` · **Service Version:** \`${CANONICAL_VERSION}\``,
    );
    expect(apiReference).toContain(`version: "${CANONICAL_VERSION}"`);

    expect(read("docs/api/openapi.yaml")).toContain(`  version: ${CANONICAL_VERSION}`);
    expect(read("docs/deployment/DOCKER.md")).toContain(`"version":"${CANONICAL_VERSION}"`);
  });

  it("keeps README MCP tool counts aligned with source registries", () => {
    function toolNames(relativePath: string, exportName: string): Set<string> {
      const source = read(relativePath);
      const exportIndex = source.indexOf(`export const ${exportName}`);
      expect(exportIndex).toBeGreaterThanOrEqual(0);

      const arrayStart = source.indexOf("[", exportIndex);
      const arrayEnd = source.indexOf("\n];", arrayStart);
      expect(arrayStart).toBeGreaterThanOrEqual(0);
      expect(arrayEnd).toBeGreaterThanOrEqual(0);

      const registry = source.slice(arrayStart, arrayEnd);
      const names = new Set<string>();
      let braceDepth = 0;
      let objectStart = -1;
      let quote: string | null = null;
      let escaped = false;

      for (let index = 0; index < registry.length; index += 1) {
        const char = registry[index];

        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
          continue;
        }

        if (char === '"' || char === "'" || char === "`") {
          quote = char;
          continue;
        }

        if (char === "{") {
          if (braceDepth === 0) objectStart = index;
          braceDepth += 1;
        } else if (char === "}" && braceDepth > 0) {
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

      expect(names.size).toBeGreaterThan(0);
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
    const readme = read("README.md");

    expect(readme).toContain(`## 🔌 MCP Server (${allTools.size} tools)`);
    expect(readme).toContain(
      `✅ ${allTools.size} tool (${planTools.size} plan + ${swarmTools.size} swarm + ${meshTools.size} mesh + ${magpieTools.size} Magpie)`,
    );
    expect(readme).toContain(`| **Plan** (${planTools.size}) |`);
    expect(readme).toContain(`| **Swarm** (${swarmTools.size}) |`);
    expect(readme).toContain(`| **Mesh** (${meshTools.size}) |`);
    expect(readme).toContain(`| **Magpie** (${magpieTools.size}) |`);
  });

  it("leaves schema and document versions at 1.0.0", () => {
    const manifestSchema = JSON.parse(read("schemas/manifest.schema.json")) as {
      properties?: Record<string, { const?: string }>;
    };
    expect(manifestSchema.properties?.schema_version?.const).toBe(SCHEMA_VERSION);

    const embedded = read("src/core/embedded-schemas.ts");
    const embeddedConst = embedded.match(/"const"\s*:\s*"([^"]+)"/);
    expect(embeddedConst?.[1]).toBe(SCHEMA_VERSION);
  });
});
