/**
 * Proof-Carrying Task Runner & Bounded-Attempt Circuit Breaker (facade).
 *
 * End-to-end state machine: verify -> scope check -> seal DAG-Merkle evidence
 * -> bounded-attempt circuit breaker -> atomic `git commit --only`.
 *
 * Implementation lives in ./proof-runner/. Public exports preserved here.
 */

export type {
  CompleteMicroTaskOptions,
  CompleteMicroTaskResult,
  FailureInfo,
} from "./proof-runner/index.js";
export {
  completeMicroTask,
  recordMicroTaskFailure,
  blockTask,
  updateWaveJson,
} from "./proof-runner/index.js";