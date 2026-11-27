import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { EvidenceLedgerEntry, ValidationIssue } from "./types.js";
import { validateEvidenceLedgerEntry, isValidEvidenceId } from "./task-quality.js";

export interface LedgerCache {
  [path: string]: Map<string, EvidenceLedgerEntry> | null | undefined;
}

function resolveLedgerPath(repoRoot: string, ledgerPath: string): string | null {
  if (!ledgerPath || typeof ledgerPath !== "string" || !hasRelativePrefix(ledgerPath)) return null;
  const candidate = resolve(repoRoot, ledgerPath);
  return candidate.startsWith(`${repoRoot}${sep()}`) ? candidate : null;
}

function hasRelativePrefix(value: string): boolean {
  const path = require("node:path");
  return !path.isAbsolute(value) && !value.startsWith("..");
}

function sep(): string {
  const path = require("node:path");
  return path.sep;
}

async function loadLedgerEntries(ledgerPath: string): Promise<Map<string, EvidenceLedgerEntry> | null> {
  let content: string;
  try {
    content = await readFile(ledgerPath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return new Map();
  }
  const entries = Array.isArray(parsed) ? parsed : (parsed as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return new Map();
  const valid = new Map<string, EvidenceLedgerEntry>();
  for (const entry of entries) {
    if (validateEvidenceLedgerEntry(entry)) continue;
    const evidence = entry as EvidenceLedgerEntry;
    if (!valid.has(evidence.id)) valid.set(evidence.id, evidence);
  }
  return valid;
}

export async function validateEvidenceReferences(
  repoRoot: string,
  taskCode: string,
  waveId: string,
  evidence: { ledger_path: string; evidence_ids?: readonly string[] } | undefined,
  ledgerCache: LedgerCache
): Promise<ValidationIssue[]> {
  const errors: ValidationIssue[] = [];
  if (!evidence) return errors;

  const ledgerPath = resolveLedgerPath(repoRoot, evidence.ledger_path);
  if (!ledgerPath) {
    errors.push({
      code: "EVIDENCE_LEDGER_MISSING",
      message: `Task ${taskCode} has invalid evidence ledger path: ${evidence.ledger_path}`,
      taskCode,
      waveId,
      path: evidence.ledger_path,
    });
    return errors;
  }

  let entries = ledgerCache[ledgerPath];
  if (entries === undefined) {
    entries = await loadLedgerEntries(ledgerPath);
    ledgerCache[ledgerPath] = entries;
  }
  if (!entries) {
    errors.push({
      code: "EVIDENCE_LEDGER_MISSING",
      message: `Task ${taskCode} references missing evidence ledger: ${evidence.ledger_path}`,
      taskCode,
      waveId,
      path: evidence.ledger_path,
    });
    return errors;
  }

  for (const id of evidence.evidence_ids ?? []) {
    if (!isValidEvidenceId(id)) {
      errors.push({
        code: "EVIDENCE_ID_UNKNOWN",
        message: `Task ${taskCode} references unknown evidence ID: ${id}`,
        taskCode,
        waveId,
        path: evidence.ledger_path,
      });
      continue;
    }
    const entry = entries.get(id);
    if (!entry) {
      errors.push({
        code: "EVIDENCE_ID_UNKNOWN",
        message: `Task ${taskCode} references unknown evidence ID: ${id}`,
        taskCode,
        waveId,
        path: evidence.ledger_path,
      });
      continue;
    }
    if (!entry.verified) {
      errors.push({
        code: "EVIDENCE_UNVERIFIED",
        message: `Task ${taskCode} references unverified evidence ID: ${id}`,
        taskCode,
        waveId,
        path: evidence.ledger_path,
      });
    }
  }

  return errors;
}