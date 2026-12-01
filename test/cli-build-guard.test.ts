import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = packageRoot;

function newestSourceMtime(sourceRoot: string): number {
  const pending = [sourceRoot];
  let newest = 0;

  while (pending.length > 0) {
    const candidate = pending.pop();
    if (!candidate) continue;

    for (const entry of readdirSync(candidate, { withFileTypes: true })) {
      const entryPath = join(candidate, entry.name);
      if (entry.isDirectory()) {
        pending.push(entryPath);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        newest = Math.max(newest, statSync(entryPath).mtimeMs);
      }
    }
  }

  return newest;
}

describe("plan-taskos root CLI build guard", () => {
  it("rebuilds a missing CLI before running the root script", () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), "plan-taskos-cli-guard-"));
    const fixtureNodeModules = join(fixtureRoot, "node_modules");
    const scriptsRoot = join(fixtureRoot, "scripts");
    const sourceRoot = join(fixtureRoot, "src");
    const cliPath = join(fixtureRoot, "dist", "cli.js");

    try {
      const rootManifest = JSON.parse(
        readFileSync(join(repoRoot, "package.json"), "utf8")
      ) as { scripts: Record<string, string> };
      const planTaskosScript = rootManifest.scripts["plan-taskos"];
      if (!planTaskosScript) throw new Error("root plan-taskos script missing");

      const buildGuardSource = join(repoRoot, "scripts", "build", "build-guard.mjs");
      if (!existsSync(buildGuardSource)) {
        throw new Error("scripts/build-guard.mjs missing");
      }

      writeFileSync(
        join(fixtureRoot, "package.json"),
        JSON.stringify(
          {
            name: "plan-taskos-cli-guard-fixture",
            private: true,
            type: "module",
            scripts: { "plan-taskos": planTaskosScript },
          },
          null,
          2
        )
      );
      writeFileSync(
        join(fixtureRoot, "tsconfig.json"),
        '{"compilerOptions":{"target":"ES2022","module":"NodeNext",' +
          '"moduleResolution":"NodeNext","outDir":"dist"},"include":["src/**/*.ts"]}'
      );
      writeFileSync(
        join(fixtureRoot, "tsconfig.check.json"),
        '{"extends":"./tsconfig.json","compilerOptions":{"noEmit":true},' +
          '"include":["src/**/*.ts"]}'
      );
      symlinkSync(join(repoRoot, "node_modules"), fixtureNodeModules, "junction");
      mkdirSync(join(scriptsRoot, "build"), { recursive: true });
      mkdirSync(sourceRoot, { recursive: true });
      writeFileSync(
        join(scriptsRoot, "build", "build-guard.mjs"),
        readFileSync(buildGuardSource)
      );
      writeFileSync(
        join(sourceRoot, "cli.ts"),
        'process.stdout.write("plan-taskos\\n");\n'
      );

      const bareCli = spawnSync(process.execPath, [cliPath, "--help"], {
        cwd: fixtureRoot,
        encoding: "utf8",
        windowsHide: true,
      });
      expect(bareCli.status).toBe(1);
      expect(bareCli.stderr).toMatch(/Cannot find module|Module not found/);

      const rootScript = spawnSync("bun", ["run", "plan-taskos", "--help"], {
        cwd: fixtureRoot,
        encoding: "utf8",
        windowsHide: true,
        shell: true,
      });

      if (rootScript.status !== 0) {
        throw new Error(
          `root script failed\nstdout:\n${rootScript.stdout}\nstderr:\n` +
            `${rootScript.stderr}\nerror:\n${rootScript.error?.message}`
        );
      }
      expect(rootScript.status).toBe(0);
      expect(rootScript.stdout).toContain("plan-taskos");
      expect(existsSync(cliPath)).toBe(true);
      expect(statSync(cliPath).mtimeMs).toBeGreaterThanOrEqual(
        newestSourceMtime(sourceRoot)
      );
    } finally {
      if (existsSync(fixtureNodeModules))
        rmSync(fixtureNodeModules, { force: true });
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  }, 30000);
});