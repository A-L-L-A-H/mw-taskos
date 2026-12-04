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

describe("release gate: confirmed merge recovery", () => {
  it("does not re-dispatch release.yml before the PR merge is confirmed", () => {
    expect(releaseYml).toContain("if [ \"$pr_state\" = \"MERGED\" ]");
    expect(releaseYml).toContain("gh workflow run ci.yml");
    expect(releaseYml).toContain("gh workflow run release.yml");
  });

  it("uses push triggers and the release-please action only", () => {
    expect(releaseYml).toContain("branches: [main]");
    expect(releaseYml).toContain("googleapis/release-please-action@");
  });

  it("enables auto-merge for the release-please PR through merge, not manual release dispatch", () => {
    expect(releaseYml).toContain("gh pr merge \"$pr_num\" --repo \"$GH_REPO\" --auto --squash");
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
