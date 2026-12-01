/**
 * Snapshot diffing.
 *
 * The observatory receives a full snapshot every two seconds. Rendering that
 * wholesale makes every transition invisible: numbers and statuses swap with no
 * signal. This module answers one question per tick: which entities actually
 * changed, so only those surfaces may animate.
 */

import type { ObservatorySnapshot, ObservatoryTaskRow } from "../types.js";

export interface SnapshotDiff {
  readonly changedTaskCodes: ReadonlySet<string>;
  readonly addedTaskCodes: ReadonlySet<string>;
  readonly changedLeaseUrns: ReadonlySet<string>;
  readonly changedProofIds: ReadonlySet<string>;
  readonly isEmpty: boolean;
}

const EMPTY_DIFF: SnapshotDiff = {
  changedTaskCodes: new Set<string>(),
  addedTaskCodes: new Set<string>(),
  changedLeaseUrns: new Set<string>(),
  changedProofIds: new Set<string>(),
  isEmpty: true,
};

function taskSignature(task: ObservatoryTaskRow): string {
  return [task.status, task.attempts, task.ready, task.deliveryStage].join("|");
}

function leaseSignature(lease: ObservatorySnapshot["leases"][number]): string {
  return [lease.agentRuntime, lease.sessionId, lease.expiresAt].join("|");
}

function proofKey(proof: ObservatorySnapshot["proofs"][number]): string {
  return `${proof.plan_id}:${proof.task_code}`;
}

export function diffSnapshot(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): SnapshotDiff {
  if (previous === null) {
    const addedTaskCodes = new Set<string>();
    for (const plan of next.plans) {
      for (const task of plan.tasks) addedTaskCodes.add(task.code);
    }
    return {
      changedTaskCodes: new Set<string>(),
      addedTaskCodes,
      changedLeaseUrns: new Set<string>(),
      changedProofIds: new Set<string>(),
      isEmpty: addedTaskCodes.size === 0,
    };
  }

  const previousTasks = new Map<string, ObservatoryTaskRow>();
  for (const plan of previous.plans) {
    for (const task of plan.tasks) previousTasks.set(task.code, task);
  }

  const changedTaskCodes = new Set<string>();
  const addedTaskCodes = new Set<string>();

  for (const plan of next.plans) {
    for (const task of plan.tasks) {
      const before = previousTasks.get(task.code);
      if (!before) {
        addedTaskCodes.add(task.code);
        continue;
      }
      if (taskSignature(before) !== taskSignature(task)) {
        changedTaskCodes.add(task.code);
      }
    }
  }

  const previousLeases = new Map<string, string>();
  for (const lease of previous.leases) {
    previousLeases.set(lease.taskUrn, leaseSignature(lease));
  }
  const changedLeaseUrns = new Set<string>();
  for (const lease of next.leases) {
    const before = previousLeases.get(lease.taskUrn);
    if (before === undefined || before !== leaseSignature(lease)) {
      changedLeaseUrns.add(lease.taskUrn);
    }
  }

  const previousProofs = new Set<string>();
  for (const proof of previous.proofs) previousProofs.add(proofKey(proof));
  const changedProofIds = new Set<string>();
  for (const proof of next.proofs) {
    const key = proofKey(proof);
    if (!previousProofs.has(key)) changedProofIds.add(key);
  }

  const isEmpty =
    changedTaskCodes.size === 0 &&
    addedTaskCodes.size === 0 &&
    changedLeaseUrns.size === 0 &&
    changedProofIds.size === 0;

  return isEmpty
    ? EMPTY_DIFF
    : { changedTaskCodes, addedTaskCodes, changedLeaseUrns, changedProofIds, isEmpty };
}
