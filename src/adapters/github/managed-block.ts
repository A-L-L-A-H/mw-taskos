import { MANAGED_BEGIN, MANAGED_END } from "./types.js";

/**
 * Split an issue body into (managedBlock, humanText) preserving human text verbatim.
 * Non-managed content outside the fence is returned untouched.
 * Collapses the newlines around the managed block to a single newline.
 */
export function splitManagedBlock(body: string): { managed: string | null; human: string } {
  const begin = body.indexOf(MANAGED_BEGIN);
  const end = body.indexOf(MANAGED_END);
  if (begin === -1 || end === -1 || end < begin) {
    return { managed: null, human: body };
  }
  const managed = body.slice(begin, end + MANAGED_END.length);
  const before = body.slice(0, begin);
  const after = body.slice(end + MANAGED_END.length);
  const beforeTrimmed = before.replace(/\n+$/, "");
  const afterTrimmed = after.replace(/^\n+/, "");
  let human: string;
  if (beforeTrimmed && afterTrimmed) {
    human = `${beforeTrimmed}\n${afterTrimmed}`;
  } else {
    human = beforeTrimmed + afterTrimmed;
  }
  return { managed, human };
}

/**
 * Extract the content hash from a managed block.
 */
export function extractManagedHash(managedBlock: string | null): string | null {
  if (!managedBlock) return null;
  const match = managedBlock.match(/<!-- moonwitness-hash: ([0-9a-f]{64}) -->/);
  return match ? match[1] : null;
}