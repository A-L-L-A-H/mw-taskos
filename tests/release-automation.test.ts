import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

describe("Release Automation Configuration", () => {
  const releaseYmlPath = path.resolve(process.cwd(), ".github/workflows/release.yml");
  const promoteYmlPath = path.resolve(process.cwd(), ".github/workflows/promote.yml");

  it("release.yml has release-please step that polls for PR merge and auto-dispatches release.yml", () => {
    const content = fs.readFileSync(releaseYmlPath, "utf8");
    
    // Assert that release.yml waits for release-please PR merge and auto-dispatches release.yml
    expect(content).toContain("pr_state");
    expect(content).toContain("MERGED");
    expect(content).toContain("gh workflow run release.yml");
    expect(content).toContain("release-please");
  });

  it("release.yml does not call unsupported action run approval endpoint", () => {
    const content = fs.readFileSync(releaseYmlPath, "utf8");
    expect(content).not.toContain("/approve");
    expect(content).not.toContain("pulls/$pr_num/check-runs");
  });

  it("promote.yml contains post-merge dispatch for release.yml", () => {
    const content = fs.readFileSync(promoteYmlPath, "utf8");
    expect(content).toContain("gh workflow run release.yml");
  });
});
