#!/usr/bin/env node
/**
 * release-await-ci.mjs — Poll GitHub Actions check runs until required checks succeed.
 *
 * Usage:
 *   node release-await-ci.mjs --sha <sha> --repo <owner/name> \
 *     --checks '["verify","commitlint","security"]' --timeout-seconds 2400 --interval-seconds 30
 *
 * Optional:
 *   --grace-seconds <n>   How long to tolerate *no* required check-run existing at all
 *                         before failing fast (default: 180). 0 disables the fast fail.
 *
 * Exit codes:
 *   0 — all required checks passed
 *   1 — a required check failed, or the overall timeout elapsed
 *   2 — invalid args, or none of the required checks ever appeared (fail fast)
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE_ARGS = { sha: '', repo: '', checks: [], timeout: 2400, interval: 30, grace: 180 };

function run(args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return '';
  }
}

/** Parse argv. Exported so the guard tests can assert defaults without spawning. */
export function parseCliArgs(argv) {
  const result = { ...BASE_ARGS, checks: [] };
  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case '--sha': result.sha = argv[++i]; break;
      case '--repo': result.repo = argv[++i]; break;
      case '--checks': result.checks = JSON.parse(argv[++i]); break;
      case '--timeout-seconds': result.timeout = parseInt(argv[++i], 10); break;
      case '--interval-seconds': result.interval = parseInt(argv[++i], 10); break;
      case '--grace-seconds': result.grace = parseInt(argv[++i], 10); break;
      default: throw new Error(`Unknown arg: ${argv[i]}`);
    }
  }
  if (!result.sha || !result.repo || result.checks.length === 0) {
    throw new Error('Missing required args: --sha --repo --checks');
  }
  return result;
}

/** Read every check-run name present on a commit (any status). */
export function fetchPresentNames(repo, sha) {
  return parseCheckRuns(fetchChecks(repo, sha));
}

function fetchChecks(repo, sha) {
  const jq = '.check_runs[] | {name: .name, conclusion: .conclusion, status: .status}';
  return run(['api', `repos/${repo}/commits/${sha}/check-runs`, '--jq', jq]);
}

/** Collapse GitHub's paginated check-runs into one entry per name, preferring the completed one. */
export function parseCheckRuns(json) {
  const byName = new Map();
  for (const line of json.split('\n')) {
    if (!line) continue;
    const r = JSON.parse(line);
    if (!byName.has(r.name) || r.status === 'completed') {
      byName.set(r.name, r);
    }
  }
  return byName;
}

/**
 * How many of the required check names are present at all, regardless of conclusion.
 * Promotion check-runs (promote, sync) and Dependabot check-runs live on the same
 * commit, so "any check-run exists" is not evidence that CI ran.
 */
export function countPresentRequired(byName, required) {
  let present = 0;
  for (const check of required) {
    if (byName.has(check)) present += 1;
  }
  return present;
}

export function validateCommitHeader(subject) {
  const length = subject.length;
  return { valid: length <= 100, length, subject };
}

export function classifyCheckConclusion(checkRun) {
  if (!checkRun) return 'pending';
  if (checkRun.status !== 'completed') return 'pending';
  if (checkRun.conclusion === 'success') return 'passed';
  if (checkRun.conclusion === 'action_required') return 'action_required';
  if (checkRun.conclusion === 'stale') return 'stale';
  return 'failed';
}

function evaluateCheck(check, checkRun) {
  if (!checkRun) {
    console.log(`  ${check}: pending (not started)`);
    return false;
  }
  if (checkRun.status !== 'completed') {
    console.log(`  ${check}: ${checkRun.status}`);
    return false;
  }
  const classification = classifyCheckConclusion(checkRun);
  if (classification === 'passed') {
    console.log(`  ${check}: success`);
    return true;
  }
  if (classification === 'action_required') {
    console.log(`  ${check}: action_required`);
    console.error(`Check ${check} requires action; promotion/release is blocked.`);
  } else if (classification === 'stale') {
    console.log(`  ${check}: stale`);
    console.error(`Check ${check} is stale; promotion/release is blocked.`);
  } else {
    console.log(`  ${check}: ${checkRun.conclusion}`);
    console.error(`Check ${check} failed with conclusion: ${checkRun.conclusion}`);
  }
  process.exit(1);
}

function allChecksPassed(byName, required) {
  for (const check of required) {
    if (!evaluateCheck(check, byName.get(check))) return false;
  }
  return true;
}

async function main() {
  const { sha, repo, checks, timeout, interval, grace } = parseCliArgs(process.argv.slice(2));
  const start = Date.now();
  const required = new Set(checks);

  console.log(`Polling checks for ${sha} on ${repo} (timeout ${timeout}s, interval ${interval}s, grace ${grace}s)`);

  while (Date.now() - start < timeout * 1000) {
    const json = fetchChecks(repo, sha);
    if (!json) {
      console.log('  No check runs yet, waiting...');
      await new Promise((resolve) => setTimeout(resolve, interval * 1000));
      continue;
    }

    const byName = parseCheckRuns(json);
    const present = countPresentRequired(byName, required);

    // Fail fast instead of idling for the full timeout when the gate was never armed:
    // a commit can carry promote/sync/Dependabot check-runs while having no CI at all.
    if (grace > 0 && present === 0 && Date.now() - start >= grace * 1000) {
      console.error(
        `None of the required checks [${[...required].join(', ')}] appeared within ${grace}s on ${sha}. ` +
          'CI was likely never dispatched for this commit.'
      );
      process.exit(2);
    }

    if (allChecksPassed(byName, required)) {
      console.log('All required checks passed.');
      process.exit(0);
    }
    await new Promise((resolve) => setTimeout(resolve, interval * 1000));
  }

  console.error(`Timeout after ${timeout}s waiting for checks`);
  process.exit(1);
}

// Only run when executed directly, so the guard tests can import the helpers.
function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main().catch((e) => { console.error(e); process.exit(2); });
}
