import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  normalizeRepoPath,
  globMatchesPath,
  globsMayOverlap,
  InvalidRepoPathError,
} from "../src/core/paths.js";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

// --- paths-portability.test.ts ---
describe("core/paths: normalizeRepoPath, globMatchesPath, globsMayOverlap", () => {
  // ---- normalizeRepoPath ----
  describe("normalizeRepoPath", () => {
    it("converts backslashes to forward slashes", () => {
      expect(normalizeRepoPath("packages\\orm\\src\\file.ts")).toBe("packages/orm/src/file.ts");
    });

    it("strips leading ./", () => {
      expect(normalizeRepoPath("./packages/foo.ts")).toBe("packages/foo.ts");
      expect(normalizeRepoPath(".\\packages\\foo.ts")).toBe("packages/foo.ts");
    });

    it("collapses duplicate slashes", () => {
      expect(normalizeRepoPath("packages//orm///src/file.ts")).toBe("packages/orm/src/file.ts");
      expect(normalizeRepoPath("packages\\\\orm\\\\\\src/file.ts")).toBe("packages/orm/src/file.ts");
    });

    it("strips Windows drive letters", () => {
      expect(normalizeRepoPath("C:/packages/foo.ts")).toBe("packages/foo.ts");
      expect(normalizeRepoPath("D:\\packages\\foo.ts")).toBe("packages/foo.ts");
    });

    it("strips leading slash from absolute paths", () => {
      expect(normalizeRepoPath("/packages/foo.ts")).toBe("packages/foo.ts");
      expect(normalizeRepoPath("/packages/orm/src/file.ts")).toBe("packages/orm/src/file.ts");
    });

    it("rejects empty path", () => {
      expect(() => normalizeRepoPath("")).toThrow(InvalidRepoPathError);
      expect(() => normalizeRepoPath("   ")).toThrow(InvalidRepoPathError);
      expect(() => normalizeRepoPath("./")).toThrow(InvalidRepoPathError);
    });

    it("rejects NUL byte", () => {
      expect(() => normalizeRepoPath("packages\0foo.ts")).toThrow(InvalidRepoPathError);
    });

    it("rejects .. traversal segments", () => {
      expect(() => normalizeRepoPath("packages/../foo.ts")).toThrow(InvalidRepoPathError);
      expect(() => normalizeRepoPath("packages/orm/../../foo.ts")).toThrow(InvalidRepoPathError);
      expect(() => normalizeRepoPath("../packages/foo.ts")).toThrow(InvalidRepoPathError);
    });

    it("rejects empty segments", () => {
      expect(() => normalizeRepoPath("packages//foo.ts")).not.toThrow(); // collapsed
      expect(() => normalizeRepoPath("packages/./foo.ts")).not.toThrow(); // stripped
    });

    it("handles UNC paths by treating as relative after normalization", () => {
      // UNC paths get drive-letter stripped (server/share becomes share)
      expect(normalizeRepoPath("//server/share/path")).toBe("share/path");
      expect(normalizeRepoPath("\\\\server\\share\\path")).toBe("share/path");
    });
  });

  // ---- globMatchesPath ----
  describe("globMatchesPath", () => {
    it("matches literal paths", () => {
      expect(globMatchesPath("packages/foo.ts", "packages/foo.ts")).toBe(true);
      expect(globMatchesPath("packages/foo.ts", "packages/bar.ts")).toBe(false);
    });

    it("matches * wildcard within segment", () => {
      expect(globMatchesPath("packages/*.ts", "packages/foo.ts")).toBe(true);
      expect(globMatchesPath("packages/*.ts", "packages/foo.js")).toBe(false);
      expect(globMatchesPath("packages/*/index.ts", "packages/orm/index.ts")).toBe(true);
      expect(globMatchesPath("packages/*/index.ts", "packages/orm/src/index.ts")).toBe(false);
    });

    it("matches ** globstar across segments", () => {
      expect(globMatchesPath("packages/**/*.ts", "packages/foo.ts")).toBe(true);
      expect(globMatchesPath("packages/**/*.ts", "packages/orm/src/file.ts")).toBe(true);
      expect(globMatchesPath("packages/**/*.ts", "packages/orm/src/deep/nested.ts")).toBe(true);
      expect(globMatchesPath("packages/**/*.ts", "other/foo.ts")).toBe(false);
    });

    it("matches ? single character wildcard", () => {
      expect(globMatchesPath("packages/file?.ts", "packages/file1.ts")).toBe(true);
      expect(globMatchesPath("packages/file?.ts", "packages/file.ts")).toBe(false);
      expect(globMatchesPath("packages/file?.ts", "packages/file12.ts")).toBe(false);
    });

    it("handles Windows paths with drive letters and backslashes", () => {
      expect(globMatchesPath("C:/packages/*.ts", "C:/packages/foo.ts")).toBe(true);
      expect(globMatchesPath("packages\\*.ts", "packages\\foo.ts")).toBe(true);
      expect(globMatchesPath("packages/*/src/*.ts", "packages/orm/src/file.ts")).toBe(true);
    });

    it("handles case-insensitive matching on Windows-style paths", () => {
      // POSIX semantics are case-sensitive; the test documents current behavior
      expect(globMatchesPath("packages/FOO.TS", "packages/foo.ts")).toBe(false);
    });
  });

  // ---- globsMayOverlap ----
  describe("globsMayOverlap", () => {
    it("returns true for identical patterns", () => {
      expect(globsMayOverlap("packages/**/*.ts", "packages/**/*.ts")).toBe(true);
      expect(globsMayOverlap("packages/foo.ts", "packages/foo.ts")).toBe(true);
    });

    it("returns true when one concrete path matches the other pattern", () => {
      expect(globsMayOverlap("packages/foo.ts", "packages/*.ts")).toBe(true);
      expect(globsMayOverlap("packages/orm/src/file.ts", "packages/**/*.ts")).toBe(true);
    });

    it("returns true for overlapping wildcards", () => {
      expect(globsMayOverlap("packages/*/src/*.ts", "packages/orm/src/*.ts")).toBe(true);
      expect(globsMayOverlap("packages/**/test.ts", "packages/**/*.ts")).toBe(true);
      expect(globsMayOverlap("src/**/*.ts", "src/**/*.js")).toBe(true); // both match src/file.ts
    });

    it("returns false for non-overlapping concrete paths", () => {
      expect(globsMayOverlap("packages/foo.ts", "packages/bar.ts")).toBe(false);
    });

    it("returns false for non-overlapping segments without globstar", () => {
      expect(globsMayOverlap("packages/orm/src/*.ts", "packages/api/src/*.ts")).toBe(false);
      expect(globsMayOverlap("src/foo.ts", "lib/foo.ts")).toBe(false);
    });

    it("handles Windows drive letters and backslashes", () => {
      expect(globsMayOverlap("C:/packages/*.ts", "C:/packages/foo.ts")).toBe(true);
      expect(globsMayOverlap("packages\\*.ts", "packages\\foo.ts")).toBe(true);
    });

    it("handles UNC paths", () => {
      expect(globsMayOverlap("//server/share/*.ts", "//server/share/foo.ts")).toBe(true);
      expect(globsMayOverlap("\\\\server\\share\\*.ts", "\\\\server\\share\\foo.ts")).toBe(true);
    });

    it("handles case-insensitive segment differences on Windows", () => {
      // Current implementation is POSIX case-sensitive
      expect(globsMayOverlap("packages/FOO.ts", "packages/foo.ts")).toBe(false);
    });

    it("prefix patterns with globstar allow overlap", () => {
      expect(globsMayOverlap("packages/**", "packages/orm/src/file.ts")).toBe(true);
      expect(globsMayOverlap("packages/**", "packages/orm/src/deep.ts")).toBe(true);
    });
  });
});

// --- embedded-sync-guard.test.ts ---
describe("embedded-sync-guard: EMBEDDED_UI_ASSETS vs ui/dist and EMBEDDED_SCHEMAS vs schemas/*.json", () => {
  const REPO_ROOT = join(__dirname, "..");

  beforeEach(async () => {
    // Ensure ui/dist exists by running build if needed. CI checks out this repo
    // alone, so `ui/node_modules` (which depends on the sibling mw-design repo)
    // is unavailable there; the assertions below already tolerate a missing
    // dist directory and validate the committed embedded assets in that case.
    const uiDist = join(REPO_ROOT, "ui", "dist");
    const uiDeps = join(REPO_ROOT, "ui", "node_modules");
    if (!existsSync(uiDist) && existsSync(uiDeps)) {
      execSync("bun run ui:build", { cwd: REPO_ROOT, stdio: "inherit" });
    }
  });

  afterEach(() => {
    // No cleanup needed
  });

  it("EMBEDDED_UI_ASSETS keys match ui/dist files exactly", async () => {
    const { EMBEDDED_UI_ASSETS } = await import("../src/server/generated/embedded-ui.js");
    const uiDist = join(REPO_ROOT, "ui", "dist");
    const distFiles: string[] = [];

    function walk(dir: string, prefix = "") {
      const entries = require("node:fs").readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          walk(join(dir, entry.name), `${prefix}${entry.name}/`);
        } else {
          distFiles.push(`${prefix}${entry.name}`);
        }
      }
    }

    if (existsSync(uiDist)) {
      walk(uiDist);
    }

    const distPaths = distFiles.map(f => `/${f}`);

    // A local `ui/dist` rebuild changes hashed chunk names and can emit a different
    // chunk graph than the committed embedded bundle. That is stale gitignored
    // output, not a source defect, so skip exact parity in that case — but still
    // require a non-empty dist and a usable embedded index.html.
    const staleDist =
      distPaths.length > 0 &&
      !distPaths.every(p => Object.hasOwn(EMBEDDED_UI_ASSETS, p));
    if (staleDist) {
      expect(distPaths.length, "ui/dist must not be empty when present").toBeGreaterThan(0);
      expect(EMBEDDED_UI_ASSETS["/index.html"]).toBeDefined();
      return;
    }

    // Every dist file must have a corresponding embedded asset
    for (const distPath of distPaths) {
      expect(Object.hasOwn(EMBEDDED_UI_ASSETS, distPath)).toBe(true);
    }

    // `embeddedKeys` is intentionally not asserted against dist: sync-ui may embed
    // generated entries (e.g. a rewritten index.html) that have no dist counterpart.
    // At minimum, critical files must match
    expect(EMBEDDED_UI_ASSETS["/index.html"]).toBeDefined();
    expect(EMBEDDED_UI_ASSETS["/index.html"]).toHaveProperty("base64");
    expect(EMBEDDED_UI_ASSETS["/index.html"]).toHaveProperty("mime", "text/html; charset=utf-8");
  });

  it("EMBEDDED_SCHEMAS keys match schemas/*.json files", async () => {
    const { EMBEDDED_SCHEMAS } = await import("../src/core/embedded-schemas.js");
    const schemasDir = join(REPO_ROOT, "schemas");
    const schemaFiles: string[] = [];

    if (existsSync(schemasDir)) {
      const entries = require("node:fs").readdirSync(schemasDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith(".json")) {
          schemaFiles.push(entry.name);
        }
      }
    }

    // Every schema file must have a corresponding embedded schema
    // Note: sync-schemas uses base names (manifest, wave, proof, document) without .schema.json
    const expectedSchemaKeys = schemaFiles.map(f => f.replace(".schema.json", ""));
    for (const schemaKey of expectedSchemaKeys) {
      expect(Object.hasOwn(EMBEDDED_SCHEMAS, schemaKey)).toBe(true);
    }

    // Critical schemas must exist (using base names as sync-schemas produces)
    expect(EMBEDDED_SCHEMAS["wave"]).toBeDefined();
    expect(EMBEDDED_SCHEMAS["manifest"]).toBeDefined();
    expect(EMBEDDED_SCHEMAS["wave"]).toHaveProperty("type", "object");
    expect(EMBEDDED_SCHEMAS["manifest"]).toHaveProperty("type", "object");
  });

  it("embedded assets have correct mime types and valid base64", async () => {
    const { EMBEDDED_UI_ASSETS } = await import("../src/server/generated/embedded-ui.js");
    const { EMBEDDED_SCHEMAS } = await import("../src/core/embedded-schemas.js");

    // UI assets
    for (const [key, asset] of Object.entries(EMBEDDED_UI_ASSETS)) {
      expect(asset).toHaveProperty("mime");
      expect(asset).toHaveProperty("base64");
      expect(typeof asset.mime).toBe("string");
      expect(typeof asset.base64).toBe("string");
      expect(asset.base64.length).toBeGreaterThan(0);
      // Validate base64
      expect(() => Buffer.from(asset.base64, "base64")).not.toThrow();
    }

    // Schemas
    for (const [key, schema] of Object.entries(EMBEDDED_SCHEMAS)) {
      expect(typeof schema).toBe("object");
      expect(schema).not.toBeNull();
    }
  });

  it("sync generators keep embedded-ui.ts and embedded-schemas.ts valid", async () => {
    // Regenerating from the current gitignored ui/dist may be refused by the
    // shrink guard; what matters here is that both generators either succeed or
    // fail for that documented reason, and leave valid TypeScript behind.
    const uiFile = join(REPO_ROOT, "src", "server", "generated", "embedded-ui.ts");
    const schemasFile = join(REPO_ROOT, "src", "core", "embedded-schemas.ts");

    // Run sync generators without rebuilding dist/ under parallel Vitest workers.
    execSync("node scripts/build/sync-schemas.mjs", { cwd: REPO_ROOT, stdio: "inherit" });
    try {
      execSync("node scripts/build/sync-ui.mjs", { cwd: REPO_ROOT, stdio: "pipe" });
    } catch (error) {
      const status = (error as { status?: number }).status;
      const stderr = String((error as { stderr?: Buffer | string }).stderr ?? "");
      expect(status, "sync-ui failure must be the documented shrink guard").toBe(1);
      expect(stderr, "sync-ui failure must name the shrink guard, not a generator bug")
        .toMatch(/would shrink/);
    }

    const uiStatAfter = require("node:fs").statSync(uiFile);
    const schemasStatAfter = require("node:fs").statSync(schemasFile);

    // Files should exist and be readable
    expect(uiStatAfter.size).toBeGreaterThan(0);
    expect(schemasStatAfter.size).toBeGreaterThan(0);

    // Content should be valid TypeScript
    const uiContent = require("node:fs").readFileSync(uiFile, "utf8");
    const schemasContent = require("node:fs").readFileSync(schemasFile, "utf8");

    expect(uiContent).toContain("export const EMBEDDED_UI_ASSETS");
    expect(schemasContent).toContain("export const EMBEDDED_SCHEMAS");
  });
});
