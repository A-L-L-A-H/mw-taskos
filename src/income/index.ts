/**
 * Income Engine — public barrel (W2-03).
 *
 * Re-exports the structural contracts and the four components: Atom Deploy,
 * Merkle Craft Ledger, Decision Arbitrage and Witness Report, plus the CLI
 * dispatcher. The engine measures shipped value and proven delivery; it does
 * not measure revenue.
 */

export * from "./types.js";
export { resolveCiState, classifyCheckRuns, parseSlugFromRemoteUrl, isExactCommitSha } from "./ci.js";
export type { CiStateResult, CiCommandRunner } from "./ci.js";
export { sealReleaseAtom } from "./atoms.js";
export type { SealReleaseAtomOptions, SealReleaseAtomResult } from "./atoms.js";
export { appendReleaseAtom, verifyReleaseChain } from "./ledger.js";
export {
  recordDecision,
  listDecisions,
  recheckDecisionPremises,
} from "./decisions.js";
export type { RecordDecisionInput } from "./decisions.js";
export { buildWitnessReport } from "./witness.js";
export type { WitnessReportOptions } from "./witness.js";
export { cmdIncome } from "./cli.js";
