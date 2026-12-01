/**
 * T28c — Zero-Dependency Telemetry & Operator Notification Event Adapters.
 *
 * Defines typed lifecycle-event SPIs (`PlanTelemetrySink`, `OperatorAlertSink`)
 * consumable by any OTLP/OTel collector, chat pager, or notification service.
 * No direct `@opentelemetry/*` imports (INV-004) and no product-specific sinks.
 *
 * Pure function-based approach — no classes, just sinks as functions.
 */

/** Typed Plan-TaskOS lifecycle event names. */
export type PlanLifecycleEventName =
  | "task.claimed"
  | "task.verified"
  | "task.proof_sealed"
  | "task.retry_escalated"
  | "task.blocked"
  | "wave.completed"
  | "sleep.invariant_proposed";

export type PlanLifecycleSeverity = "info" | "warn" | "error";

export interface PlanLifecycleEvent {
  readonly name: PlanLifecycleEventName;
  readonly severity: PlanLifecycleSeverity;
  readonly planId: string;
  readonly taskCode?: string;
  readonly waveId?: string;
  /** Attempt count after escalation / circuit breaker trip. */
  readonly attempts?: number;
  /** Model tier that attempted (or would attempt next). */
  readonly modelTier?: string;
  readonly reason?: string;
  readonly timestamp: string;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Telemetry sink SPI. Implementations forward events to OTel
 * (`apps/agent-observability`) or any other observability backend.
 */
export type PlanTelemetrySink = (event: PlanLifecycleEvent) => void;

/** Severity implied by each lifecycle event name. */
export const EVENT_DEFAULT_SEVERITY: Readonly<
  Record<PlanLifecycleEventName, PlanLifecycleSeverity>
> = {
  "task.claimed": "info",
  "task.verified": "info",
  "task.proof_sealed": "info",
  "task.retry_escalated": "warn",
  "task.blocked": "error",
  "wave.completed": "info",
  "sleep.invariant_proposed": "warn",
};

/**
 * Events that should surface to a human operator (WhatsApp / orm-notification
 * pagers). Everything else stays telemetry-only.
 */
export const OPERATOR_ALERT_EVENTS: ReadonlySet<PlanLifecycleEventName> = new Set([
  "task.retry_escalated",
  "task.blocked",
  "sleep.invariant_proposed",
]);

/**
 * Operator alert sink SPI (WhatsApp bot, notification service, ...).
 */
export type OperatorAlertSink = (event: PlanLifecycleEvent, message: string) => void;

function formatRetryEscalated(subject: string, event: PlanLifecycleEvent): string {
  const tier = event.modelTier ?? "next tier";
  return `⚠️ ${subject}: retry #${event.attempts ?? 1} escalated to '${tier}' — ${event.reason ?? "verify failed"}`;
}

function formatTaskBlocked(subject: string, event: PlanLifecycleEvent): string {
  return `⛔ ${subject}: blocked after ${event.attempts ?? 0} attempts — ${event.reason ?? "circuit breaker tripped"}`;
}

function formatSleepInvariant(subject: string, reason: string | undefined): string {
  return `🧠 ${subject}: sleep consolidation proposed invariant — ${reason ?? "review required"}`;
}

function formatDefault(name: string, subject: string, reason: string | undefined): string {
  return `${name}: ${subject} — ${reason ?? ""}`.trim();
}

/**
 * Deterministic one-line human message for an operator-facing event.
 */
export function renderOperatorAlertMessage(event: PlanLifecycleEvent): string {
  const subject = event.taskCode ?? event.waveId ?? event.planId;
  switch (event.name) {
    case "task.retry_escalated":
      return formatRetryEscalated(subject, event);
    case "task.blocked":
      return formatTaskBlocked(subject, event);
    case "sleep.invariant_proposed":
      return formatSleepInvariant(subject, event.reason);
    default:
      return formatDefault(event.name, subject, event.reason);
  }
}

/**
 * Fan-out sink dispatching every event to all registered sinks. Pure and
 * synchronous; sinks own any async/network behavior.
 */
export function createFanoutSink(sinks: readonly PlanTelemetrySink[]): PlanTelemetrySink {
  return (event: PlanLifecycleEvent): void => {
    for (const sink of sinks) {
      sink(event);
    }
  };
}

/**
 * Telemetry sink that additionally pages the operator alert sink whenever an
 * event name is in `OPERATOR_ALERT_EVENTS`.
 */
export function createAlertingSink(
  telemetry: PlanTelemetrySink,
  alerts: OperatorAlertSink
): PlanTelemetrySink {
  return (event: PlanLifecycleEvent): void => {
    telemetry(event);
    if (OPERATOR_ALERT_EVENTS.has(event.name)) {
      alerts(event, renderOperatorAlertMessage(event));
    }
  };
}

/**
 * No-op sink (default when no telemetry backend is wired).
 */
export const nullTelemetrySink: PlanTelemetrySink = (_event: PlanLifecycleEvent): void => {
  /* intentionally empty */
};

export { nullTelemetrySink as NullTelemetrySink };
export { createAlertingSink as AlertingTelemetrySink };
export { createFanoutSink as FanoutTelemetrySink };

/**
 * Convenience factory to build a standard telemetry stack:
 * - null sink if no sinks provided
 * - fanout if multiple sinks
 * - alerting wrapper if alert sink provided
 */
export function buildTelemetryStack(opts: {
  telemetrySinks?: readonly PlanTelemetrySink[];
  alertSink?: OperatorAlertSink;
}): PlanTelemetrySink {
  const { telemetrySinks = [], alertSink } = opts;

  let sink: PlanTelemetrySink;
  if (telemetrySinks.length === 0) {
    sink = nullTelemetrySink;
  } else if (telemetrySinks.length === 1) {
    sink = telemetrySinks[0];
  } else {
    sink = createFanoutSink(telemetrySinks);
  }

  if (alertSink) {
    sink = createAlertingSink(sink, alertSink);
  }

  return sink;
}

/**
 * Emit a lifecycle event through the telemetry stack.
 * Safe to call even if stack is null sink.
 */
export function emitLifecycleEvent(
  stack: PlanTelemetrySink,
  name: PlanLifecycleEventName,
  planId: string,
  extra: Partial<PlanLifecycleEvent> = {}
): void {
  const event: PlanLifecycleEvent = {
    name,
    severity: EVENT_DEFAULT_SEVERITY[name] ?? "info",
    planId,
    timestamp: new Date().toISOString(),
    ...extra,
  };
  stack(event);
}