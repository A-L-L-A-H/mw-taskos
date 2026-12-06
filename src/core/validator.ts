import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep as pathSep } from "node:path";
import { fileURLToPath } from "node:url";
import * as Ajv2020Namespace from "ajv/dist/2020.js";
import * as formatsModule from "ajv-formats";
import type {
  LoadedPlanBundle,
  PlanManifest,
  WaveDefinition,
  PlanTaskIR,
  DocumentNodeIR,
  ProofEnvelope,
  EvidenceLedgerEntry,
  ValidationIssue,
  PlanValidationResult,
  RepoInvariantRule,
  SpecSection,
} from "./types.js";
import { normalizeRepoPath, globMatchesPath } from "./paths.js";
import { canonicalJson, sha256Hex } from "./redaction.js";
import { validateTaskVerifyCommands, type VerifyCommandPolicyOptions } from "./verify-policy.js";
import { validateTaskQuality, validateEvidenceLedgerEntry, type TaskQualityViolation } from "./task-quality.js";
import { validateProofEnvelope, checkProofExists } from "./proof-validation.js";
import { validateEvidenceReferences } from "./evidence-reference-validation.js";
import { validateSpecParity } from "./spec-parity-validation.js";
import { loadInvariantRules, validateInvariants } from "./invariant-validation.js";
import { EMBEDDED_SCHEMAS } from "./embedded-schemas.js";

function unwrapCallable<T>(mod: unknown, namedKey?: string): T {
  let current: unknown = mod;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof current === "function") return current as T;
    if (!current || typeof current !== "object") break;
    const record = current as Record<string, unknown>;
    if (namedKey && typeof record[namedKey] === "function") {
      return record[namedKey] as T;
    }
    if ("default" in record && record.default !== undefined) {
      current = record.default;
      continue;
    }
    break;
  }
  return current as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv2020Module = unwrapCallable<new (opts?: Record<string, unknown>) => any>(Ajv2020Namespace, "Ajv2020");
const addFormatsFn = unwrapCallable<(ajv: unknown, opts: { mode: string }) => void>(formatsModule);

type Ajv2020 = InstanceType<typeof Ajv2020Module>;

const __dirname = dirname(fileURLToPath(import.meta.url));

interface ValidationIssueInternal {
  readonly code: string;
  readonly message: string;
  readonly taskCode?: string;
  readonly path?: string;
  readonly waveId?: string;
}

let ajvCache: Ajv2020 | null = null;
export let manifestValidator: ReturnType<Ajv2020["compile"]> | null = null;
export let waveValidator: ReturnType<Ajv2020["compile"]> | null = null;
export let proofValidator: ReturnType<Ajv2020["compile"]> | null = null;
export let documentValidator: ReturnType<Ajv2020["compile"]> | null = null;

export function getAjv(): Ajv2020 {
  if (ajvCache) return ajvCache;
  const ajv = new Ajv2020Module({ strict: true, allErrors: true });
  addFormatsFn(ajv, { mode: "full" });
  ajvCache = ajv;
  return ajv;
}

async function loadSchema<T>(name: string): Promise<T> {
  try {
    const content = await readFile(join(__dirname, "..", "..", "schemas", `${name}.schema.json`), "utf8");
    return JSON.parse(content) as T;
  } catch {
    const embedded = EMBEDDED_SCHEMAS[name];
    if (embedded) return embedded as unknown as T;
    throw new Error(`Schema not found on disk or in embedded fallback: ${name}`);
  }
}

let validatorsInitialized = false;

export async function getValidators() {
  if (validatorsInitialized) return;
  const ajv = getAjv();
  const [manifestSchema, waveSchema, proofSchema, documentSchema] = await Promise.all([
    loadSchema("manifest"),
    loadSchema("wave"),
    loadSchema("proof"),
    loadSchema("document"),
  ]);
  manifestValidator = ajv.compile(manifestSchema);
  waveValidator = ajv.compile(waveSchema);
  proofValidator = ajv.compile(proofSchema);
  documentValidator = ajv.compile(documentSchema);
  validatorsInitialized = true;
}

export function validateSchema(
  validator: ReturnType<Ajv2020["compile"]> | null,
  data: unknown,
  context: string
): ValidationIssue[] {
  if (!validator) return [{ code: "SCHEMA_COMPILE_FAILED", message: `Schema validator not initialized: ${context}` }];
  const valid = validator(data);
  if (valid) return [];
  return (validator.errors || []).map((e: { keyword?: string; instancePath?: string; message?: string }) => ({
    code: `SCHEMA_${e.keyword?.toUpperCase() || "ERROR"}`,
    message: `${context}: ${e.instancePath || "/"} ${e.message || "invalid"}`,
    path: e.instancePath,
  }));
}

function collectAllTasks(bundle: LoadedPlanBundle): Array<{ task: PlanTaskIR; waveId: string }> {
  const all: Array<{ task: PlanTaskIR; waveId: string }> = [];
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      all.push({ task, waveId: wave.wave_id });
    }
  }
  return all;
}

export interface ValidatePlanBundleOptions {
  readonly invariants?: readonly RepoInvariantRule[];
  readonly verifyPolicy?: VerifyCommandPolicyOptions;
  /** Filesystem root for resolving spec files, ledgers, and proof envelopes. */
  readonly repoRoot?: string;
}

function resolveBundleRoot(bundle: LoadedPlanBundle, options?: ValidatePlanBundleOptions): string {
  if (options?.repoRoot) return resolve(options.repoRoot);
  if (bundle.source_path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(bundle.source_path)) {
    return resolve(bundle.source_path, "..", "..");
  }
  return process.cwd();
}

export async function validatePlanBundle(
  bundle: LoadedPlanBundle,
  options?: ValidatePlanBundleOptions
): Promise<PlanValidationResult> {
  await getValidators();

  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const repoRoot = resolveBundleRoot(bundle, options);

  // 1. Schema conformance
  if (bundle.format === "plan-taskos/v1") {
    const manifestErrors = validateSchema(manifestValidator, bundle.manifest, "manifest");
    errors.push(...manifestErrors);

    for (const wave of bundle.waves) {
      const waveErrors = validateSchema(waveValidator, wave, `wave ${wave.wave_id}`).map((e) => ({
        ...e,
        waveId: wave.wave_id,
      }));
      errors.push(...waveErrors);
    }

    for (const doc of bundle.documents) {
      const docErrors = validateSchema(documentValidator, doc, `document ${doc.slug}`).map((e) => ({
        ...e,
        path: doc.path,
      }));
      errors.push(...docErrors);
    }
  }

  // 2. Unique URN and code across all waves; depends_on targets exist
  const allTasks = collectAllTasks(bundle);
  const urnSet = new Set<string>();
  const codeSet = new Set<string>();

  for (const { task, waveId } of allTasks) {
    if (urnSet.has(task.urn)) {
      errors.push({
        code: "DUPLICATE_URN",
        message: `Duplicate URN: ${task.urn}`,
        taskCode: task.code,
        waveId,
      });
    }
    urnSet.add(task.urn);

    if (codeSet.has(task.code)) {
      errors.push({
        code: "DUPLICATE_CODE",
        message: `Duplicate task code: ${task.code}`,
        taskCode: task.code,
        waveId,
      });
    }
    codeSet.add(task.code);
  }

  for (const { task, waveId } of allTasks) {
    for (const dep of task.graph.depends_on) {
      if (!codeSet.has(dep)) {
        errors.push({
          code: "MISSING_DEPENDENCY",
          message: `Task ${task.code} depends on non-existent task: ${dep}`,
          taskCode: task.code,
          waveId,
        });
      }
    }
  }

  // 3. Spec Parity (.plan/ bundles)
  if (bundle.format !== "roadmap/v2") {
    for (const { task, waveId } of allTasks) {
      const specErrors = await validateSpecParity(repoRoot, task, waveId);
      errors.push(...specErrors);
    }
  }

  // 4. Path Containment
  for (const { task, waveId } of allTasks) {
    for (const file of task.governance.owner_files || []) {
      try {
        normalizeRepoPath(file);
      } catch (e) {
        errors.push({
          code: "INVALID_PATH",
          message: `Task ${task.code} owner_file invalid: ${e instanceof Error ? e.message : String(e)}`,
          taskCode: task.code,
          waveId,
          path: file,
        });
      }
    }
    for (const glob of task.governance.owner_globs || []) {
      try {
        normalizeRepoPath(glob);
      } catch (e) {
        errors.push({
          code: "INVALID_GLOB",
          message: `Task ${task.code} owner_glob invalid: ${e instanceof Error ? e.message : String(e)}`,
          taskCode: task.code,
          waveId,
          path: glob,
        });
      }
    }
  }

  // 5. Anti-Fake-Completion Check (v2 format only)
  if (bundle.format === "plan-taskos/v1") {
    for (const { task, waveId } of allTasks) {
      const proofErrors = await validateProofEnvelope(repoRoot, bundle.manifest.plan_id, task.code, task.urn);
      if (proofErrors.length > 0) {
        errors.push(...proofErrors);
      }
      if (task.lifecycle.status !== "done") continue;
      const proofExists = await checkProofExists(repoRoot, bundle.manifest.plan_id, task.code);
      if (!proofExists) {
        warnings.push({
          code: "MISSING_PROOF_WARNING",
          message: `Task ${task.code} is done but proof envelope not verified`,
          taskCode: task.code,
          waveId,
        });
      }
    }
  }

  // 6. Path-Matched Invariants
  const invariantRules = options?.invariants ?? (await loadInvariantRules(repoRoot));
  for (const { task, waveId } of allTasks) {
    const invariantWarnings = validateInvariants(task, waveId, invariantRules);
    warnings.push(...invariantWarnings);
  }

  // 7. V30: Realistic Verify Command Policy & 8. Task Quality Validation (.plan/ bundles)
  if (bundle.format !== "roadmap/v2") {
    for (const { task, waveId } of allTasks) {
      const verifyViolations = validateTaskVerifyCommands(task, options?.verifyPolicy);
      for (const violation of verifyViolations) {
        errors.push({
          code: violation.code,
          message:
            `Task ${task.code} verify command rejected (V30): ` +
            `${violation.reason} [${violation.matchedRule}] -> "${violation.cmd}"`,
          taskCode: task.code,
          waveId,
        });
      }
    }

    for (const { task, waveId } of allTasks) {
      const qualityViolations = validateTaskQuality(task, waveId);
      for (const violation of qualityViolations) {
        errors.push({
          code: violation.code,
          message: violation.message,
          taskCode: violation.taskCode,
          waveId: violation.waveId,
          path: violation.path,
        });
      }
    }
  }

  // 9. Evidence ledger references resolve to verified entries.
  const ledgerCache: Record<string, Map<string, EvidenceLedgerEntry> | null> = {};
  for (const { task, waveId } of allTasks) {
    const evidenceErrors = await validateEvidenceReferences(
      repoRoot,
      task.code,
      waveId,
      task.projections.evidence,
      ledgerCache
    );
    errors.push(...evidenceErrors);
  }

  return {
    valid: errors.length === 0,
    errors: Object.freeze(errors),
    warnings: Object.freeze(warnings),
  };
}