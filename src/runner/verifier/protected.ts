/**
 * Protected Surfaces — checks for D12 isolation and CI template security gates.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { VerifierCheck } from "./types.js";

const D12_PATHS = [
  "packages/orm/src/services.ts",
  "apps/api/src/commands",
  "apps/api/src/lifecycle",
];

const CI_TEMPLATE_CHECKS: Record<string, string[]> = {
  "ci-go.yml": ["gitleaks", "govulncheck"],
  "ci-rust.yml": ["gitleaks", "cargo audit"],
  "ci-bun.yml": ["gitleaks", "bun audit"],
  "ci-python.yml": ["gitleaks", "pip-audit", "bandit"],
  "ci-expo.yml": ["gitleaks", "npm audit"],
  "ci-data.yml": ["gitleaks"],
};

async function checkD12Path(wsRoot: string, p: string): Promise<VerifierCheck> {
  const fullPath = join(wsRoot, "mw-xv", p);
  try {
    await stat(fullPath);
    return {
      name: `protected:d12:${p}`,
      ok: true,
      detail: "exists (protected — do not modify without owner approval)",
      severity: "info",
    };
  } catch {
    return {
      name: `protected:d12:${p}`,
      ok: false,
      detail: "missing (expected for D12 isolation)",
      severity: "warning",
    };
  }
}

function templateNeedleCheck(filename: string, needle: string, present: boolean): VerifierCheck {
  return {
    name: `ci-template:${filename}:${needle}`,
    ok: present,
    detail: present ? `${needle} present` : `${filename} missing security gate: ${needle}`,
    severity: present ? "info" : "error",
  };
}

async function checkTemplate(wsRoot: string, filename: string, required: readonly string[]): Promise<VerifierCheck[]> {
  const path = join(wsRoot, ".github", "workflow-templates", filename);
  try {
    const text = await readFile(path, "utf8");
    return required.map((needle) => templateNeedleCheck(filename, needle, text.includes(needle)));
  } catch {
    return [{
      name: `ci-template:${filename}`,
      ok: false,
      detail: `missing CI template ${filename}`,
      severity: "error",
    }];
  }
}

export async function checkProtectedSurfaces(wsRoot: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];

  for (const p of D12_PATHS) {
    checks.push(await checkD12Path(wsRoot, p));
  }

  for (const [filename, required] of Object.entries(CI_TEMPLATE_CHECKS)) {
    checks.push(...await checkTemplate(wsRoot, filename, required));
  }

  return checks;
}
