/**
 * Task quality validation helpers.
 * Checks task size limits, acceptance criteria quality, and antislop markers.
 */

import type { PlanTaskIR } from "./types.js";

export interface TaskQualityViolation {
  readonly code: string;
  readonly message: string;
  readonly taskCode: string;
  readonly waveId: string;
  readonly path?: string;
}

const NON_BINARY_WORDS = [
  "bagus", "rapih", "proper", "better", "modern",
  "user-friendly", "clean", "nice", "good", "best",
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
    return {
      code: "TASK_TOO_LARGE",
      message: `Task ${task.code} has ${ownerCount} owner_files (max 3)`,
      taskCode: task.code,
      waveId: "",
    };
  }
  if (criteriaCount > 5) {
    return {
      code: "TASK_TOO_LARGE",
      message: `Task ${task.code} has ${criteriaCount} acceptance criteria (max 5)`,
      taskCode: task.code,
      waveId: "",
    };
  }
  return null;
}

function checkAcceptanceCriteria(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];
  const criteria = task.verification.acceptance_criteria ?? [];

  for (const criterion of criteria) {
    const lower = criterion.toLowerCase();
    for (const word of NON_BINARY_WORDS) {
      if (lower.includes(word)) {
        violations.push({
          code: "ACCEPTANCE_NOT_BINARY",
          message: `Criterion "${criterion}" contains non-binary word "${word}" — must be testable true/false`,
          taskCode: task.code,
          waveId: "",
        });
        break;
      }
    }
    if (criterion.includes(EM_DASH)) {
      violations.push({
        code: "ANTISLOP_CLAIM",
        message: `Criterion "${criterion}" contains em dash — remove or use regular dash`,
        taskCode: task.code,
        waveId: "",
      });
    }
  }
  return violations;
}

function checkAntislopText(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];
  const text = [
    task.title,
    ...task.verification.acceptance_criteria,
    ...task.governance.do_not ?? [],
  ].join(" ");

  if (text.includes(EM_DASH)) {
    violations.push({
      code: "ANTISLOP_CLAIM",
      message: `Task ${task.code} text contains em dash — remove or use regular dash`,
      taskCode: task.code,
      waveId: "",
    });
  }

  for (const buzz of BUZZWORDS) {
    if (text.toLowerCase().includes(buzz.toLowerCase())) {
      violations.push({
        code: "ANTISLOP_CLAIM",
        message: `Task ${task.code} contains buzzword "${buzz}" — remove or substantiate with evidence`,
        taskCode: task.code,
        waveId: "",
      });
    }
  }

  return violations;
}

function checkEvidenceReferences(task: PlanTaskIR): TaskQualityViolation[] {
  const violations: TaskQualityViolation[] = [];
  const evidence = task.projections.evidence;
  if (!evidence) return violations;

  if (evidence.evidence_ids) {
    for (const id of evidence.evidence_ids) {
      if (!/^EV-\d{3,}$/.test(id)) {
        violations.push({
          code: "EVIDENCE_ID_UNKNOWN",
          message: `Evidence ID "${id}" does not match format EV-NNN`,
          taskCode: task.code,
          waveId: "",
        });
      }
    }
  }

  if (evidence.mainstream_pattern && evidence.mainstream_pattern.length < 20) {
    violations.push({
      code: "EVIDENCE_WEAK",
      message: `mainstream_pattern too short — describe the pattern being avoided`,
      taskCode: task.code,
      waveId: "",
    });
  }

  if (evidence.deliberate_departure && evidence.deliberate_departure.length < 20) {
    violations.push({
      code: "EVIDENCE_WEAK",
      message: `deliberate_departure too short — explain the design decision`,
      taskCode: task.code,
      waveId: "",
    });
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

  violations.push(...checkAcceptanceCriteria(task).map(v => ({ ...v, waveId })));
  violations.push(...checkAntislopText(task).map(v => ({ ...v, waveId })));
  violations.push(...checkEvidenceReferences(task).map(v => ({ ...v, waveId })));

  return violations;
}

export function validateEvidenceLedgerEntry(entry: unknown): TaskQualityViolation | null {
  if (!entry || typeof entry !== "object") {
    return { code: "EVIDENCE_INVALID", message: "Entry must be an object", taskCode: "", waveId: "" };
  }
  const e = entry as Record<string, unknown>;
  if (!e.id || typeof e.id !== "string" || !/^EV-\d{3,}$/.test(e.id)) {
    return { code: "EVIDENCE_ID_UNKNOWN", message: `Invalid evidence ID: ${e.id}`, taskCode: "", waveId: "" };
  }
  const validTypes = ["paper", "github", "docs", "workspace", "blog", "other"];
  if (!e.source_type || !validTypes.includes(e.source_type as string)) {
    return { code: "EVIDENCE_INVALID", message: `Invalid source_type: ${e.source_type}`, taskCode: "", waveId: "" };
  }
  if (!e.url || typeof e.url !== "string") {
    return { code: "EVIDENCE_INVALID", message: "Missing URL", taskCode: "", waveId: "" };
  }
  if (!e.accessed_at || typeof e.accessed_at !== "string") {
    return { code: "EVIDENCE_INVALID", message: "Missing accessed_at", taskCode: "", waveId: "" };
  }
  if (!e.claim || typeof e.claim !== "string") {
    return { code: "EVIDENCE_INVALID", message: "Missing claim", taskCode: "", waveId: "" };
  }
  if (e.verified === true && (!e.accessed_at || !/^\d{4}-\d{2}-\d{2}$/.test(e.accessed_at as string))) {
    return { code: "EVIDENCE_UNVERIFIED", message: "Verified entries must have valid accessed_at date", taskCode: "", waveId: "" };
  }
  return null;
}