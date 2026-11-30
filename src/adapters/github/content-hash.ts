import { sha256Hex } from "../../core/redaction.js";
import type { ManagedState } from "./types.js";

/**
 * Normalized SHA-256 over managed body + managed labels + milestone.
 * Identical remote state => identical hash => `noop`.
 */
export function computeManagedContentHash(state: ManagedState): string {
  const normalized = [
    state.body.trim().replace(/\r\n/g, "\n"),
    [...state.labels].map((l) => l.trim()).sort().join(","),
    state.milestone?.trim() ?? "",
  ].join("\u0000");
  return sha256Hex(normalized);
}