export interface TaskQualityViolationLike {
  readonly code: string;
  readonly message: string;
  readonly taskCode: string;
  readonly waveId: string;
  readonly path?: string;
}

type EntryCheck = (entry: Record<string, unknown>) => TaskQualityViolationLike | null;

const VALID_SOURCE_TYPES = ["paper", "github", "docs", "workspace", "blog", "other"];
const VALID_CONFIDENCE = ["high", "medium", "low"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EVIDENCE_ID = /^EV-\d{3,}$/;

const RULES: readonly EntryCheck[] = [
  (e) =>
    !isValidEvidenceId(e.id)
      ? violation("EVIDENCE_ID_UNKNOWN", `Invalid evidence ID: ${e.id}`)
      : null,
  (e) =>
    !isValidSourceType(e.source_type)
      ? violation("EVIDENCE_INVALID", `Invalid source_type: ${e.source_type}`)
      : null,
  (e) =>
    !hasNonEmptyString(e.title)
      ? violation("EVIDENCE_INVALID", "Missing title")
      : null,
  (e) =>
    !isHttpUrl(e.url) ? violation("EVIDENCE_INVALID", `Invalid URL: ${e.url}`) : null,
  (e) =>
    !isValidAccessDate(e.accessed_at)
      ? violation("EVIDENCE_INVALID", `Invalid accessed_at date: ${e.accessed_at}`)
      : null,
  (e) =>
    !hasNonEmptyString(e.claim)
      ? violation("EVIDENCE_INVALID", "Missing claim")
      : null,
  (e) =>
    !hasNonEmptyString(e.relevance)
      ? violation("EVIDENCE_INVALID", "Missing relevance")
      : null,
  (e) =>
    !isValidConfidence(e.confidence)
      ? violation("EVIDENCE_INVALID", `Invalid confidence: ${e.confidence}`)
      : null,
  (e) =>
    !isValidBoolean(e.verified)
      ? violation("EVIDENCE_INVALID", `Invalid verified flag: ${e.verified}`)
      : null,
  (e) =>
    e.verified && !isHttpUrl(e.url)
      ? violation("EVIDENCE_UNVERIFIED", "Verified entry has no source URL")
      : null,
];

export function validateEvidenceLedgerEntry(entry: unknown): TaskQualityViolationLike | null {
  if (!isRecord(entry)) {
    return violation("EVIDENCE_INVALID", "Entry must be an object");
  }
  for (const rule of RULES) {
    const result = rule(entry);
    if (result) return result;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidEvidenceId(value: unknown): value is string {
  return typeof value === "string" && EVIDENCE_ID.test(value);
}

function violation(code: string, message: string): TaskQualityViolationLike {
  return { code, message, taskCode: "", waveId: "" };
}

function isValidSourceType(value: unknown): boolean {
  return typeof value === "string" && VALID_SOURCE_TYPES.includes(value);
}

function hasNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidAccessDate(value: unknown): boolean {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidConfidence(value: unknown): boolean {
  return typeof value === "string" && VALID_CONFIDENCE.includes(value);
}

function isValidBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}