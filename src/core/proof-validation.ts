import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { validateSchema, getValidators, proofValidator } from "./validator.js";
import type { ProofEnvelope, ValidationIssue } from "./types.js";

export async function validateProofEnvelope(
  repoRoot: string,
  planId: string,
  taskCode: string,
  taskUrn: string
): Promise<ValidationIssue[]> {
  const errors: ValidationIssue[] = [];
  const proofPath = join(repoRoot, ".plan", planId, "evidence", `${taskCode}.proof.json`);

  let content: string;
  try {
    content = await readFile(proofPath, "utf8");
  } catch {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [
      {
        code: "PROOF_SCHEMA_INVALID",
        message: `Proof envelope is not valid JSON: ${proofPath}`,
        taskCode,
      },
    ];
  }

  await getValidators();
  const schemaErrors = validateSchema(
    proofValidator,
    parsed,
    `proof ${proofPath}`
  );
  if (schemaErrors.length > 0) {
    return schemaErrors.map((e) => ({ ...e, taskCode }));
  }

  const envelope = parsed as ProofEnvelope;
  if (envelope.task_urn !== taskUrn) {
    return [
      {
        code: "PROOF_SCHEMA_INVALID",
        message: `Proof envelope task_urn mismatch: expected ${taskUrn}, found ${envelope.task_urn}`,
        taskCode,
      },
    ];
  }

  return errors;
}

export async function checkProofExists(
  repoRoot: string,
  planId: string,
  taskCode: string
): Promise<boolean> {
  const proofPath = join(repoRoot, ".plan", planId, "evidence", `${taskCode}.proof.json`);
  try {
    await stat(proofPath);
    return true;
  } catch {
    return false;
  }
}