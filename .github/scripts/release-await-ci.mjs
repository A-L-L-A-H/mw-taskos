#!/usr/bin/env node
/**
 * release-await-ci.mjs — Poll GitHub Actions check runs until required checks succeed.
 *
 * Usage:
 *   node release-await-ci.mjs --sha <sha> --repo <owner/name> \
 *     --checks '["verify","commitlint","security"]' --timeout-seconds 2400 --interval-seconds 30
 *
 * Exit codes:
 *   0 — all required checks passed
 *   1 — timeout or failure
 *   2 — invalid args
 */
import { execFileSync } from 'node:child_process';

function run(args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return '';
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  const result = { sha: '', repo: '', checks: [], timeout: 2400, interval: 30 };
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--sha': result.sha = args[++i]; break;
      case '--repo': result.repo = args[++i]; break;
      case '--checks': result.checks = JSON.parse(args[++i]); break;
      case '--timeout-seconds': result.timeout = parseInt(args[++i], 10); break;
      case '--interval-seconds': result.interval = parseInt(args[++i], 10); break;
      default: console.error(`Unknown arg: ${args[i]}`); process.exit(2);
    }
  }
  if (!result.sha || !result.repo || result.checks.length === 0) {
    console.error('Missing required args: --sha --repo --checks');
    process.exit(2);
  }
  return result;
}

function fetchChecks(repo, sha) {
  const jq = '.check_runs[] | {name: .name, conclusion: .conclusion, status: .status}';
  return run(['api', `repos/${repo}/commits/${sha}/check-runs`, '--jq', jq]);
}

function parseCheckRuns(json) {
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

function evaluateCheck(check, checkRun) {
  if (!checkRun) {
    console.log(`  ${check}: pending (not started)`);
    return false;
  }
  if (checkRun.status !== 'completed') {
    console.log(`  ${check}: ${checkRun.status}`);
    return false;
  }
  if (checkRun.conclusion === 'success') {
    console.log(`  ${check}: success`);
    return true;
  }
  console.log(`  ${check}: ${checkRun.conclusion}`);
  console.error(`Check ${check} failed with conclusion: ${checkRun.conclusion}`);
  process.exit(1);
}

function allChecksPassed(byName, required) {
  for (const check of required) {
    if (!evaluateCheck(check, byName.get(check))) return false;
  }
  return true;
}

async function main() {
  const { sha, repo, checks, timeout, interval } = parseArgs();
  const start = Date.now();
  const required = new Set(checks);

  console.log(`Polling checks for ${sha} on ${repo} (timeout ${timeout}s, interval ${interval}s)`);

  while (Date.now() - start < timeout * 1000) {
    const json = fetchChecks(repo, sha);
    if (!json) {
      console.log('  No check runs yet, waiting...');
      await new Promise((resolve) => setTimeout(resolve, interval * 1000));
      continue;
    }
    if (allChecksPassed(parseCheckRuns(json), required)) {
      console.log('All required checks passed.');
      process.exit(0);
    }
    await new Promise((resolve) => setTimeout(resolve, interval * 1000));
  }

  console.error(`Timeout after ${timeout}s waiting for checks`);
  process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
