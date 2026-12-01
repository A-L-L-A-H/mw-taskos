/**
 * Server-side snapshot delta.
 *
 * The observatory already pushes a full snapshot every two seconds. That frame
 * is the reconciliation baseline, not the change signal: it tells the client
 * what the world looks like, never what moved. This module extracts the second
 * part so the client can animate a specific task instead of re-rendering
 * everything.
 */

import type { ObservatorySnapshot } from "./discovery-types.js";

export interface TaskUpdate {
  readonly code: string;
  readonly planId: string;
  readonly status: string;
  readonly attempts: number;
  readonly ready: boolean;
}

export interface TaskUpdateFrame {
  readonly event: "task.update";
  readonly generatedAt: string;
  readonly tasks: readonly TaskUpdate[];
}

interface TaskFingerprint {
  readonly status: string;
  readonly attempts: number;
  readonly ready: boolean;
  readonly deliveryStage: string;
}

function taskKey(planId: string, code: string): string {
  return `${planId}:${code}`;
}

function indexTasks(snapshot: ObservatorySnapshot): Map<string, TaskFingerprint> {
  const index = new Map<string, TaskFingerprint>();
  for (const plan of snapshot.plans) {
    for (const task of plan.tasks) {
      index.set(taskKey(plan.planId, task.code), {
        status: task.status,
        attempts: task.attempts,
        ready: task.ready,
        deliveryStage: task.deliveryStage,
      });
    }
  }
  return index;
}

function sameFingerprint(left: TaskFingerprint, right: TaskFingerprint): boolean {
  return (
    left.status === right.status &&
    left.attempts === right.attempts &&
    left.ready === right.ready &&
    left.deliveryStage === right.deliveryStage
  );
}

export function buildDelta(
  previous: ObservatorySnapshot | null,
  next: ObservatorySnapshot
): TaskUpdateFrame | null {
  if (previous === null) return null;

  const before = indexTasks(previous);
  const updates: TaskUpdate[] = [];

  for (const plan of next.plans) {
    for (const task of plan.tasks) {
      const previousTask = before.get(taskKey(plan.planId, task.code));
      const current: TaskFingerprint = {
        status: task.status,
        attempts: task.attempts,
        ready: task.ready,
        deliveryStage: task.deliveryStage,
      };
      if (previousTask === undefined || !sameFingerprint(previousTask, current)) {
        updates.push({
          code: task.code,
          planId: task.planId,
          status: task.status,
          attempts: task.attempts,
          ready: task.ready,
        });
      }
    }
  }

  if (updates.length === 0) return null;

  return {
    event: "task.update",
    generatedAt: next.generatedAt,
    tasks: updates,
  };
}
