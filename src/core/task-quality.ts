/**
 * Task quality validation helpers.
 * Checks task size limits, acceptance criteria quality, and antislop markers.
 */

import type { PlanTaskIR } from "./types.js";
import { isValidEvidenceId, validateEvidenceLedgerEntry as validateEntry } from "./evidence-ledger-validation.js";

export interface TaskQualityViolation {
  readonly code: string;
  readonly message: string;
  readonly taskCode: string;
  readonly waveId: string;
  readonly path?: string;
}

export { validateEntry as validateEvidenceLedgerEntry, isValidEvidenceId };

const NON_BINARY_WORDS = [
  "bagus", "rapih", "proper", "better", "modern",
  "user-friendly", "clean up", "nice", "good", "best",
  "optimized", "robust", "scalable", "efficient",
  "seamless", "intuitive", "elegant", "smooth"
] as const;

const BUZZWORDS = [
  "AI Powered", "Revolutionary", "Next Generation",
   "Seamless", "Cutting Edge", "Game Changer",
  "Paradigm Shift", "Best Practice", "State of the Art"
] as const;

const EM_DASH = "—";

function checkTaskSize(task: PlanTaskIR): TaskQualityViolation | null {
  const ownerCount = (task.governance.owner_files ?? []).length;
  const criteriaCount = (task.verification.acceptance_criteria ?? []).length;

  if (ownerCount > 3) {
    return violation("TASK_TOO_LARGE", `Task ${task.code} has ${ownerCount} owner_files (max 3)`, task.code);
  }
  if (criteriaCount > 5) {
    return violation("TASK_TOO_LARGE", `Task ${task.code} has ${criteriaCount} acceptance criteria (max 5)`, task.code);
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NON_BINARY_PATTERNS = NON_BINARY_WORDS.map((word) => ({
  word,
  regex: new RegExp(`\\b${escapeRegExp(word)}\\b`, "i"),
}));

function checkAcceptanceCriteria(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];

  for (const criterion of task.verification.acceptance_criteria ?? []) {
    const match = NON_BINARY_PATTERNS.find(({ regex }) => regex.test(criterion));
    if (match) {
      violations.push(violation(
        "ACCEPTANCE_NOT_BINARY",
        `Criterion "${criterion}" contains non-binary word "${match.word}"`,
        task.code
      ));
    }
  }
  return violations;
}

function checkAntislopText(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];
  const texts = [task.title, ...(task.verification.acceptance_criteria ?? []), ...(task.governance.do_not ?? [])];

  for (const text of texts) {
    if (text.includes(EM_DASH)) {
      violations.push(violation("ANTISLOP_CLAIM", `Text "${text}" contains em dash`, task.code));
    }
  }

  const joined = texts.join(" ").toLowerCase();
  for (const buzz of BUZZWORDS) {
    if (joined.includes(buzz.toLowerCase())) {
      violations.push(violation("ANTISLOP_CLAIM", `Task ${task.code} contains buzzword "${buzz}"`, task.code));
    }
  }

  return violations;
}

function checkEvidenceReferences(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];
  const evidence = task.projections.evidence;
  if (!evidence) return violations;

  if (!hasText(evidence.ledger_path)) {
    violations.push(violation("EVIDENCE_LEDGER_MISSING", `Task ${task.code} has no evidence ledger path`, task.code));
  }

  for (const id of evidence.evidence_ids ?? []) {
    if (!isValidEvidenceId(id)) {
      violations.push(violation("EVIDENCE_ID_UNKNOWN", `Evidence ID "${id}" does not match EV-NNN`, task.code));
    }
  }

  if (evidence.mainstream_pattern && evidence.mainstream_pattern.length < 20) {
    violations.push(violation("EVIDENCE_WEAK", "mainstream_pattern too short", task.code));
  }
  if (evidence.deliberate_departure && evidence.deliberate_departure.length < 20) {
    violations.push(violation("EVIDENCE_WEAK", "deliberate_departure too short", task.code));
  }

  return violations;
}

export function validateTaskQuality(
  task: PlanTaskIR,
  waveId: string
): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];

  const sizeViolation = checkTaskSize(task);
  if (sizeViolation) violations.push({ ...sizeViolation, waveId });

  violations.push(...checkAcceptanceCriteria(task).map((v) => ({ ...v, waveId })));
  violations.push(...checkAntislopText(task).map((v) => ({ ...v, waveId })));
  violations.push(...checkEvidenceReferences(task).map((v) => ({ ...v, waveId })));

  return violations;
}

function violation(code: string, message: string, taskCode: string): TaskQualityViolation {
  return { code, message, taskCode, waveId: "" };
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
