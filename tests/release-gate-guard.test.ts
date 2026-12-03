import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Guards the release gate against the two regressions that stalled it:
 *
 * 1. The dispatch guard keyed on check-run *count*. Promotion (`promote`, `sync`)
 *    and Dependabot check-runs live on the same commit as CI, so `total_count`
 *    was never zero on `main` and `ci.yml` was never dispatched. The gate then
 *    waited 1800s for check names that could not appear.
 * 2. The release-please job re-dispatched `release.yml` for any already-merged
 *    release-please PR, regardless of commit, spawning an endless chain of
 *    identical Release runs on the same SHA.
 */

const repoRoot = resolve(import.meta.dirname, "..");
const releaseYml = readFileSync(resolve(repoRoot, ".github/workflows/release.yml"), "utf8");
const awaitScriptPath = resolve(repoRoot, ".github/scripts/release-await-ci.mjs");
const awaitScript = readFileSync(awaitScriptPath, "utf8");

describe("release gate: CI dispatch guard", () => {
  it("keys dispatch on the required CI check names, not on the check-run count", () => {
    // The old guard: total_count === 0.
    expect(releaseYml).not.toContain(".total_count");

    // The new guard reads names and compares against the required CI checks.
    expect(releaseYml).toContain(".check_runs[].name");
    expect(releaseYml).toContain("verify (ubuntu-24.04)");
    expect(releaseYml).toContain("verify (windows-latest)");
    expect(releaseYml).toContain("security");
  });

  it("dispatches ci.yml on main only when no required CI check-run exists", () => {
    expect(releaseYml).toContain("gh workflow run ci.yml --repo \"$GH_REPO\" --ref main");
    // The dispatch decision must be driven by the count of *required* checks.
    expect(releaseYml).toMatch(/if \[ "\$present" -eq 0 \]/);
  });
});

describe("release gate: no self re-dispatch loop", () => {
  it("passes the release-please job the exact target SHA from ensure-ci", () => {
    // get-sha is an output of the ensure-ci job; referencing steps.get-sha from the
    // release-please job silently resolves to an empty string.
    expect(releaseYml).toContain("TARGET_SHA: ${{ needs.ensure-ci.outputs.sha }}");
    expect(releaseYml).not.toContain("TARGET_SHA: ${{ steps.get-sha.outputs.sha }}");
  });

  it("refuses to re-dispatch when this run created the release", () => {
    expect(releaseYml).toContain("RELEASE_CREATED: ${{ steps.release.outputs.release_created }}");
    expect(releaseYml).toMatch(/if \[ "\$RELEASE_CREATED" = "true" \]; then/);
  });

  it("refuses to re-dispatch a commit that already has a tag resolving to it", () => {
    expect(releaseYml).toContain("/git/refs/tags");
    expect(releaseYml).toContain('grep -Fxq "$TARGET_SHA" "$tag_shas_file"');
    // Annotated tags point at a tag object, so the object must be resolved.
    expect(releaseYml).toContain('if [ "$type" = "tag" ]');
  });

  it("scopes the merged release-please PR lookup to the target commit", () => {
    // The unscoped `.[0].mergeCommit.oid` matched any historical merge forever.
    expect(releaseYml).not.toContain("jq '.[0].mergeCommit.oid // empty'");
    expect(releaseYml).toContain("select(.mergeCommit.oid ==");
  });
});

describe("release gate: release-await-ci helper", () => {
  interface CheckRun {
    name: string;
    status: string;
    conclusion: string | null;
  }
  interface AwaitCiModule {
    parseCliArgs: (argv: string[]) => {
      sha: string;
      repo: string;
      checks: string[];
      timeout: number;
      interval: number;
      grace: number;
    };
    parseCheckRuns: (json: string) => Map<string, CheckRun>;
    countPresentRequired: (byName: Map<string, CheckRun>, required: Iterable<string>) => number;
  }

  // The helper is a workflow script (plain .mjs) with no declarations of its own.
  const load = async (): Promise<AwaitCiModule> =>
    (await import(pathToFileURL(awaitScriptPath).href)) as AwaitCiModule;

  it("exposes a grace window so a never-armed gate fails fast", () => {
    expect(awaitScript).toContain("--grace-seconds");
    expect(awaitScript).toContain("process.exit(2)");
  });

  it("counts only required check names, ignoring promote/sync/Dependabot", async () => {
    const { countPresentRequired } = await load();
    const byName = new Map<string, CheckRun>([
      ["promote", { name: "promote", status: "completed", conclusion: "skipped" }],
      ["sync", { name: "sync", status: "completed", conclusion: "success" }],
      ["Dependabot", { name: "Dependabot", status: "completed", conclusion: "failure" }],
    ]);
    const required = new Set(["verify (ubuntu-24.04)", "verify (windows-latest)", "security"]);

    // This is exactly the state of main HEAD b0411e5: unrelated check-runs, no CI.
    expect(countPresentRequired(byName, required)).toBe(0);

    byName.set("security", { name: "security", status: "in_progress", conclusion: null });
    expect(countPresentRequired(byName, required)).toBe(1);
  });

  it("collapses duplicate check-runs per name, preferring the completed one", async () => {
    const { parseCheckRuns } = await load();
    const json = [
      '{"name":"security","status":"completed","conclusion":"success"}',
      '{"name":"security","status":"queued","conclusion":null}',
      '{"name":"verify (ubuntu-24.04)","status":"completed","conclusion":"failure"}',
    ].join("\n");
    const byName = parseCheckRuns(json);
    expect(byName.size).toBe(2);
    expect(byName.get("security")?.conclusion).toBe("success");
  });

  it("defaults the grace window and keeps the documented exit codes", async () => {
    const { parseCliArgs } = await load();
    const args = parseCliArgs(["--sha", "abc", "--repo", "o/r", "--checks", '["security"]']);
    expect(args.grace).toBe(180);
    expect(args.timeout).toBe(2400);
    expect(() => parseCliArgs(["--sha", "abc"])).toThrow();
  });
});
