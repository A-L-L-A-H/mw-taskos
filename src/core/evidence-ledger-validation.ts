export interface TaskQualityViolationLike {
  readonly code: string;
  readonly message: string;
  readonly taskCode: string;
  readonly waveId: string;
  readonly path?: string;
}

const VALID_SOURCE_TYPES = ["paper", "github", "docs", "workspace", "blog", "other"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateEvidenceLedgerEntry(entry: unknown): TaskQualityViolationLike | null {
  if (!entry || typeof entry !== "object") {
    return evidenceViolation("EVIDENCE_INVALID", "Entry must be an object");
  }
  const evidence = entry as Record<string, unknown>;
  if (!isValidEvidenceId(evidence.id)) {
    return evidenceViolation("EVIDENCE_ID_UNKNOWN", `Invalid evidence ID: ${evidence.id}`);
  }
  if (!isValidSourceType(evidence.source_type)) {
    return evidenceViolation("EVIDENCE_INVALID", `Invalid source_type: ${evidence.source_type}`);
  }
  if (!hasNonEmptyString(evidence.url)) {
    return evidenceViolation("EVIDENCE_INVALID", "Missing URL");
  }
  if (!isValidAccessDate(evidence.accessed_at)) {
    return evidenceViolation("EVIDENCE_INVALID", "Missing valid accessed_at date");
  }
  if (!hasNonEmptyString(evidence.claim)) {
    return evidenceViolation("EVIDENCE_INVALID", "Missing claim");
  }
  return null;
}

function evidenceViolation(code: string, message: string): TaskQualityViolationLike {
  return { code, message, taskCode: "", waveId: "" };
}

function isValidEvidenceId(value: unknown): boolean {
  return typeof value === "string" && /^EV-\d{3,}$/.test(value);
}

function isValidSourceType(value: unknown): boolean {
  return typeof value === "string" && VALID_SOURCE_TYPES.includes(value);
}

function hasNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isValidAccessDate(value: unknown): boolean {
  return typeof value === "string" && ISO_DATE.test(value);
}
