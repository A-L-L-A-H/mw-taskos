/**
 * Composite Verifier — runs cross-repo verification suite (facade).
 *
 * Implementation lives in ./verifier/. Public exports preserved here.
 */

export type { VerifierResult, VerifierCheck, VerifierOptions } from "./verifier/index.js";
export { runCompositeVerifier, formatVerifierOutput } from "./verifier/index.js";