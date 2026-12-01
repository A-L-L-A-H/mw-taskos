// CLI doctor checks (plan bundles + brain integrity).
import { join } from "node:path";
import { discoverPlans } from "./core/loader.js";
import type { LoadedPlanBundle } from "./core/types.js";
import { validatePlanBundle } from "./core/validator.js";
import { proveDisjointOwnership } from "./core/disjoint-prover.js";
import { buildWorkGraphDag } from "./core/dag.js";
import { openBrainStore } from "./brain/storage.js";
import { initializeBrainSchema } from "./brain/schema.js";
import type { PlanTaskIR } from "./core/types.js";

type DoctorCheck = { name: string; ok: boolean; detail: string };

function allTasks(bundle: LoadedPlanBundle): PlanTaskIR[] {
  return bundle.waves.flatMap((w) => w.tasks);
}

function out(payload: unknown, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else if (typeof payload === "string") {
    process.stdout.write(`${payload}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  }
}

async function openStoreFor(repoRoot: string) {
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  const store = await openBrainStore({ dbPath });
  initializeBrainSchema(store);
  return store;
}

async function checkPlanBundles(repoRoot: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const bundles = await discoverPlans(repoRoot);
  for (const bundle of bundles) {
    const validation = await validatePlanBundle(bundle);
    const proof = proveDisjointOwnership(allTasks(bundle));
    const dag = buildWorkGraphDag(allTasks(bundle));
    checks.push({
      name: `plan:${bundle.manifest.plan_id}`,
      ok: validation.errors.length === 0 && proof.conflicts.length === 0 && dag.cycles.length === 0,
      detail: `errors=${validation.errors.length} conflicts=${proof.conflicts.length} cycles=${dag.cycles.length}`,
    });
  }
  return checks;
}

async function checkBrainIntegrity(repoRoot: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  try {
    const store = await openStoreFor(repoRoot);
    try {
      const integrity = store.get("PRAGMA integrity_check;") as { integrity_check?: string } | undefined;
      checks.push({
        name: "brain:integrity",
        ok: integrity?.integrity_check === "ok",
        detail: integrity?.integrity_check ?? "unknown",
      });
      const proofs = store.all(
        "SELECT envelope_sha256, merkle_root FROM proof_ledger;"
      ) as Array<{ envelope_sha256: string; merkle_root: string }>;
      checks.push({
        name: "brain:proofs",
        ok: proofs.every(
          (p) => typeof p.envelope_sha256 === "string" && p.envelope_sha256.length === 64
        ),
        detail: `${proofs.length} proof(s), ${proofs.filter((p) => !p.merkle_root).length} without merkle_root`,
      });
      const staleLeases = store.all(
        "SELECT COUNT(*) AS c FROM leases WHERE released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');"
      ) as Array<{ c: number }>;
      checks.push({
        name: "brain:leases",
        ok: (staleLeases[0]?.c ?? 0) === 0,
        detail: `${staleLeases[0]?.c ?? 0} stale lease(s)`,
      });
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({ name: "brain:open", ok: false, detail: `${(e as Error).message} (${dbPath})` });
  }
  return checks;
}

export async function cmdDoctor(repoRoot: string, json: boolean): Promise<void> {
  const checks = [
    ...(await checkPlanBundles(repoRoot)),
    ...(await checkBrainIntegrity(repoRoot)),
  ];

  const ok = checks.every((c) => c.ok);
  const textReport = [
    `Cek Kesehatan Kelas (doctor): ${ok ? "PASS — semua meja & crayon sehat!" : "FAIL — ada barang yang perlu dirapihin"}`,
    ...checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.name} — ${c.detail}`),
  ].join("\n");
  out(json ? { ok, checks } : textReport, json);
  if (!ok) process.exitCode = 1;
}