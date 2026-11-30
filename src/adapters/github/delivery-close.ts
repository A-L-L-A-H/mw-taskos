import type { PlanTaskIR, DeliveryClosePolicy } from "./types.js";

/**
 * Determine whether a completed task may have its issue closed.
 * BOTH work proof (done) AND delivery stage must satisfy the policy.
 */
export function canCloseIssue(
  task: PlanTaskIR,
  policy: DeliveryClosePolicy = { requiredDeliveryStage: ["in_main", "released", "na"] }
): { closeable: boolean; reason: string } {
  const workDone = task.lifecycle.status === "done";
  const deliveryStage = task.lifecycle.delivery_stage;
  if (!workDone) {
    return { closeable: false, reason: "work_status is not done" };
  }
  if (!policy.requiredDeliveryStage.includes(deliveryStage)) {
    return { closeable: false, reason: `delivery_stage '${deliveryStage}' does not satisfy close policy` };
  }
  return { closeable: true, reason: "work done and delivery verified" };
}