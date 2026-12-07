import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PlanTaskIR, ValidationIssue } from "./types.js";

export interface SpecSection {
  readonly heading: string;
  readonly line: number;
}

const TASK_CODE_TOKEN = "[A-Z]\\d+(?:[._-]\\d+)+|[A-Z]\\d{2,4}";

function normalizeSpecCode(code: string): string {
  return code.replace(/[._-]/g, "_");
}

export async function loadSpecSections(repoRoot: string, specPath: string): Promise<SpecSection[]> {
  try {
    const fullPath = join(repoRoot, specPath);
    const content = await readFile(fullPath, "utf8");
    const lines = content.split(/\r?\n/);
    const sections: SpecSection[] = [];
    const headingRe = new RegExp(
      `^#{2,3}\\s+(?:(?:-\\s+)?\\[[ xX]\\]\\s+)?(${TASK_CODE_TOKEN})(?![A-Za-z0-9_.-])`
    );
    for (let i = 0; i < lines.length; i++) {
      const match = headingRe.exec(lines[i]);
      if (match) {
        sections.push({ heading: match[1], line: i + 1 });
      }
    }
    return sections;
  } catch {
    return [];
  }
}

export async function validateSpecParity(
  repoRoot: string,
  task: PlanTaskIR,
  waveId: string
): Promise<ValidationIssue[]> {
  const errors: ValidationIssue[] = [];
  const anchorRe = new RegExp(`#(${TASK_CODE_TOKEN})$`);

  for (const specFile of task.knowledge.spec_files || []) {
    const cleanSpecPath = specFile.split("#")[0];
    const sections = await loadSpecSections(repoRoot, cleanSpecPath);
    const anchorMatch = specFile.match(anchorRe);
    if (anchorMatch) {
      const specTaskCode = anchorMatch[1];
      const normalizedAnchor = normalizeSpecCode(specTaskCode);
      const hasSection = sections.some(
        (s) => s.heading === specTaskCode || normalizeSpecCode(s.heading) === normalizedAnchor
      );
      if (!hasSection) {
        errors.push({
          code: "MISSING_SPEC_SECTION",
          message: `Task ${task.code} spec_ref ${specFile} points to missing section ${specTaskCode}`,
          taskCode: task.code,
          waveId,
          path: specFile,
        });
      }
    }
  }

  return errors;
}