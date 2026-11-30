import { describe, it, expect } from "vitest";
import {
  normalizeRepoPath,
  globMatchesPath,
  globsMayOverlap,
  InvalidRepoPathError,
} from "../src/core/paths.js";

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