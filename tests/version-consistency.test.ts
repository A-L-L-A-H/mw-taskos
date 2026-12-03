import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();
const CANONICAL_VERSION = "1.2.0";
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

describe("canonical version consistency", () => {
  it("keeps package.json, release manifest, and release-please config aligned on 1.2.0", () => {
    const pkg = JSON.parse(read("package.json")) as { version: string };
    const manifest = JSON.parse(read(".release-please-manifest.json")) as Record<string, string>;
    const releaseConfig = JSON.parse(read("release-please-config.json")) as {
      packages?: Record<string, { "version-file"?: string; "extra-files"?: string[] }>;
    };

    expect(pkg.version).toBe(CANONICAL_VERSION);
    expect(manifest["."]).toBe(CANONICAL_VERSION);
    const pkgConfig = releaseConfig.packages?.["."];
    expect(pkgConfig?.["version-file"]).toBe("package.json");
    expect(pkgConfig?.["extra-files"]).toContain("src/core/version.ts");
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

  it("reports 1.2.0 from healthz and MCP initialize", async () => {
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

  it("reports 1.2.0 from the CLI version flag", () => {
    const cliSource = read("src/cli.ts");
    expect(cliSource).toContain("process.stdout.write(`@moonwitness/plan-taskos ${APP_VERSION}\\n`)");
    expect(cliSource).not.toContain("@moonwitness/plan-taskos 1.0.0");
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
