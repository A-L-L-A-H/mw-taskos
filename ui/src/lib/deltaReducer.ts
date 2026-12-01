/**
 * Client-side application of a `task.update` frame.
 *
 * The server sends the full snapshot as the reconciliation baseline and a delta
 * whenever a task moves. Applying the delta keeps the rest of the tree intact,
 * so React only re-renders the surfaces that actually changed.
 */

import type { ObservatorySnapshot } from "../types.js";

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

export function applyDelta(
  snapshot: ObservatorySnapshot,
  frame: TaskUpdateFrame
): ObservatorySnapshot {
  if (frame.tasks.length === 0) return snapshot;

  const updates = new Map<string, TaskUpdate>();
  for (const update of frame.tasks) {
    updates.set(`${update.planId}:${update.code}`, update);
  }

  let touched = false;

  const plans = snapshot.plans.map((plan) => {
    let planTouched = false;
    const tasks = plan.tasks.map((task) => {
      const update = updates.get(`${plan.planId}:${task.code}`) ?? updates.get(`:${task.code}`);
      if (!update) return task;
      planTouched = true;
      return {
        ...task,
        status: update.status,
        attempts: update.attempts,
        ready: update.ready,
      };
    });
    if (!planTouched) return plan;
    touched = true;
    const done = tasks.filter((t) => t.status === "done" || t.status === "skipped").length;
    const blocked = tasks.filter((t) => t.status === "blocked").length;
    const inProgress = tasks.filter((t) => t.status === "in_progress").length;
    const pct = tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100);
    return { ...plan, tasks, done, blocked, inProgress, pct };
  });

  if (!touched) return snapshot;

  return { ...snapshot, generatedAt: frame.generatedAt, plans };
}
