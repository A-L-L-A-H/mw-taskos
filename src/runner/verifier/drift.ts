/**
 * Drift Checker — orchestrates cross-repo workspace consistency checks.
 *
 * Sub-checks live in sibling modules: ports, repo basics/README, folder
 * contracts/hygiene, forbidden patterns/CI, and lockfiles/env.
 */

import type { VerifierCheck } from "./types.js";

import {
  checkPorts,
  checkPortReference,
} from "./drift-ports.js";
import {
  checkRepoBasics,
  checkReadme,
} from "./drift-repo.js";
import {
  checkFolderContracts,
  checkHygiene,
} from "./drift-folder.js";
import {
  checkForbiddenPatterns,
  checkCiWorkflows,
} from "./drift-security.js";
import {
  checkLockfiles,
  checkTrackedEnvFiles,
} from "./drift-lockfiles.js";

export {
  checkPorts,
  checkPortReference,
} from "./drift-ports.js";
export {
  checkRepoBasics,
  checkReadme,
} from "./drift-repo.js";
export {
  checkFolderContracts,
  checkHygiene,
} from "./drift-folder.js";
export {
  checkForbiddenPatterns,
  checkCiWorkflows,
} from "./drift-security.js";
export {
  checkLockfiles,
  checkTrackedEnvFiles,
} from "./drift-lockfiles.js";

export async function checkDrift(
  repoRoot: string,
  manifest: any,
  strict: boolean
): Promise<VerifierCheck[]> {
  const allChecks: VerifierCheck[] = [];

  allChecks.push(...(await checkPorts(manifest)));

  for (const entry of manifest.repositories) {
    allChecks.push(...(await checkRepoBasics(repoRoot, entry, strict)));
    allChecks.push(...(await checkReadme(repoRoot, entry)));
    allChecks.push(...(await checkPortReference(repoRoot, entry)));
    allChecks.push(...(await checkFolderContracts(repoRoot, entry)));
    allChecks.push(...(await checkHygiene(repoRoot, entry)));
    allChecks.push(...(await checkForbiddenPatterns(repoRoot, entry)));
    allChecks.push(...(await checkCiWorkflows(repoRoot, entry)));
    allChecks.push(...(await checkLockfiles(repoRoot, entry)));
    allChecks.push(...(await checkTrackedEnvFiles(repoRoot, entry)));
  }

  return allChecks;
}