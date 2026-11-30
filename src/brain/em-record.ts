/**
 * Episodic Memory — recordEpisode.
 * Writes to SQLite `episodic_memory` + graph edges AND appends a
 * deterministic line to `.plan/memory/episodes.jsonl` (Git-portable).
 */

import type { BrainStorageDriver } from "./storage.js";
import { redactSensitiveText, sha256Hex } from "../core/redaction.js";
import { join } from "node:path";
import {
  EpisodeInput,
  RecordEpisodeResult,
  createEpisodeRow,
  episodeKey,
  episodeFilePath,
  insertEpisodeAndEdges,
} from "./em-types.js";

async function appendJsonlLine(filePath: string, line: string): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(filePath, ".."), { recursive: true });
  const { appendFile } = await import("node:fs/promises");
  await appendFile(filePath, line + "\n", "utf8");
}

export async function recordEpisode(
  store: BrainStorageDriver,
  repoRoot: string,
  input: EpisodeInput
): Promise<RecordEpisodeResult> {
  const redacted = redactSensitiveText(input.summary, input.owner_files ?? []);
  const summaryRedacted = redacted.text;
  const provenanceSha = sha256Hex(
    JSON.stringify({
      summary: summaryRedacted,
      kind: input.kind ?? "failure",
      owner_files: input.owner_files ?? [],
      task_urn: input.task_urn ?? "",
      plan_id: input.plan_id ?? "",
    })
  );
  const episodeId = episodeKey(`${provenanceSha}|${input.task_urn ?? ""}`);

  const row = createEpisodeRow(input, summaryRedacted, provenanceSha, episodeId);

  insertEpisodeAndEdges(store, row, input.owner_files ?? []);

  // Git-portable append to episodes.jsonl (deterministic, order-stable).
  const jsonlLine = JSON.stringify({
    episode_id: row.episode_id,
    kind: row.kind,
    summary: row.summary_redacted,
    failure_pattern: row.failure_pattern,
    owner_files: input.owner_files ?? [],
    task_urn: row.task_urn,
    plan_id: row.plan_id,
    importance_bps: row.importance_bps,
    status: row.status,
    reversible: row.reversible === 1,
    provenance_sha256: row.provenance_sha256,
    recorded_at: row.recorded_at,
  });
  await appendJsonlLine(episodeFilePath(repoRoot), jsonlLine);

  return {
    episode_id: row.episode_id,
    provenance_sha256: row.provenance_sha256,
    summary_redacted: row.summary_redacted,
    redacted: redacted.redacted,
  };
}