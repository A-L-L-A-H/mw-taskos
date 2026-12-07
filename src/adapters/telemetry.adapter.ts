/**
 * T28c — Zero-Dependency Telemetry & Operator Notification Event Adapters.
 *
 * Defines typed lifecycle-event SPIs (`PlanTelemetrySink`, `OperatorAlertSink`)
 * consumable by any OTLP/OTel collector, chat pager, or notification service.
 * No direct `@opentelemetry/*` imports (INV-004) and no product-specific sinks.
 *
 * Pure function-based approach — no classes, just sinks as functions.
 */

import { redactCommandSecrets } from "../core/redaction.js";

/** Typed Plan-TaskOS lifecycle event names. */
export type PlanLifecycleEventName =
  | "task.claimed"
  | "task.verified"
  | "task.proof_sealed"
  | "task.retry_escalated"
  | "task.blocked"
  | "wave.completed"
  | "sleep.invariant_proposed"
  | "agent.crashed"
  | "agent.stalled";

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
  "agent.crashed": "error",
  "agent.stalled": "warn",
};

/**
 * Events that should surface to a human operator (WhatsApp / orm-notification
 * pagers). Everything else stays telemetry-only.
 */
export const OPERATOR_ALERT_EVENTS: ReadonlySet<PlanLifecycleEventName> = new Set([
  "task.retry_escalated",
  "task.blocked",
  "sleep.invariant_proposed",
  "agent.crashed",
  "agent.stalled",
]);

/**
 * Operator alert sink SPI (WhatsApp bot, notification service, ...).
 * May return a Promise so alerting wrappers can trigger fallbacks on rejection.
 */
export type OperatorAlertSink = (event: PlanLifecycleEvent, message: string) => unknown;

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
  const subject = event.taskCode ?? String(event.attributes?.member ?? event.waveId ?? event.planId);
  let raw: string;
  switch (event.name) {
    case "task.retry_escalated":
      raw = formatRetryEscalated(subject, event);
      break;
    case "task.blocked":
      raw = formatTaskBlocked(subject, event);
      break;
    case "sleep.invariant_proposed":
      raw = formatSleepInvariant(subject, event.reason);
      break;
    case "agent.crashed":
      raw = `💥 ${subject}: agent crashed — ${event.reason ?? "process_dead"}`;
      break;
    case "agent.stalled":
      raw = `⏳ ${subject}: agent stalled — ${event.reason ?? "idle timeout"}`;
      break;
    default:
      raw = formatDefault(event.name, subject, event.reason);
      break;
  }
  return redactCommandSecrets(raw);
}

export interface AlertingSinkOptions {
  /** Per-entity (`event:entityId`) cooldown in ms. Default 0 when omitted (backward-compatible), recommended 300_000 in daemon. */
  readonly entityCooldownMs?: number;
  /** Global rate-limit window in ms. Default 60_000. */
  readonly rateWindowMs?: number;
  /** Max alerts delivered per `rateWindowMs` before batching into a digest. Default Infinity (disabled unless set). */
  readonly maxAlertsPerWindow?: number;
  /** Quiet hours start (0-23, local or UTC per `useUtcQuietHours`). */
  readonly quietHoursStart?: number;
  /** Quiet hours end (0-23, exclusive). Supports wrap-around (e.g. 22 -> 7). */
  readonly quietHoursEnd?: number;
  /** Interpret quiet hours in UTC instead of local time. Default true. */
  readonly useUtcQuietHours?: boolean;
  /** Fallback webhook URL invoked when primary alert sink fails or is omitted. */
  readonly fallbackWebhookUrl?: string;
  /** Optional custom fallback sink (takes precedence over `fallbackWebhookUrl` if provided). */
  readonly fallbackAlertSink?: OperatorAlertSink;
  /** Custom fetch implementation for webhook fallback (for tests). */
  readonly fetchImpl?: typeof fetch;
  /** Clock override (ms since epoch) for deterministic tests. */
  readonly nowMs?: () => number;
}

function isWithinQuietHours(
  nowMs: number,
  start: number | undefined,
  end: number | undefined,
  useUtc: boolean
): boolean {
  if (typeof start !== "number" || typeof end !== "number") return false;
  if (start === end) return false;
  const d = new Date(nowMs);
  const hour = useUtc ? d.getUTCHours() : d.getHours();
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Wrap-around (e.g. 22 -> 7)
  return hour >= start || hour < end;
}

function resolveAlertEntityId(event: PlanLifecycleEvent): string {
  if (event.taskCode) return event.taskCode;
  const member = event.attributes?.member;
  if (typeof member === "string" && member.trim()) return member.trim();
  if (event.waveId) return event.waveId;
  return event.planId;
}

function createWebhookFallbackSink(
  webhookUrl: string,
  fetchImpl: typeof fetch = fetch
): OperatorAlertSink {
  return async (event: PlanLifecycleEvent, message: string): Promise<void> => {
    const safeMessage = redactCommandSecrets(message);
    await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: event.name,
        severity: event.severity,
        planId: event.planId,
        taskCode: event.taskCode,
        timestamp: event.timestamp,
        message: safeMessage,
      }),
    });
  };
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
 *
 * Supports dedupe key (`event:entityId`), per-entity cooldown, global rate
 * limiting / digest batching, quiet hours, secret redaction, and webhook
 * fallback when the primary alert sink fails or is disabled.
 */
export function createAlertingSink(
  telemetry: PlanTelemetrySink,
  alerts?: OperatorAlertSink | null,
  options: AlertingSinkOptions = {}
): PlanTelemetrySink {
  const entityCooldownMs = Math.max(0, options.entityCooldownMs ?? 0);
  const rateWindowMs = Math.max(1000, options.rateWindowMs ?? 60_000);
  const maxAlertsPerWindow = options.maxAlertsPerWindow ?? Number.POSITIVE_INFINITY;
  const useUtcQuietHours = options.useUtcQuietHours ?? true;
  const clock = options.nowMs ?? (() => Date.now());

  const fallback: OperatorAlertSink | null =
    options.fallbackAlertSink ??
    (options.fallbackWebhookUrl
      ? createWebhookFallbackSink(options.fallbackWebhookUrl, options.fetchImpl)
      : null);

  const lastSentByKey = new Map<string, number>();
  const recentSentTimestamps: number[] = [];
  const digestBuffer: string[] = [];

  const deliver = (event: PlanLifecycleEvent, message: string): void => {
    const safeMessage = redactCommandSecrets(message);
    if (!alerts) {
      if (fallback) {
        void Promise.resolve(fallback(event, safeMessage)).catch(() => {});
      }
      return;
    }
    try {
      const res = alerts(event, safeMessage);
      if (res && typeof (res as Promise<void>).catch === "function") {
        void (res as Promise<void>).catch(() => {
          if (fallback) {
            void Promise.resolve(fallback(event, safeMessage)).catch(() => {});
          }
        });
      }
    } catch {
      if (fallback) {
        void Promise.resolve(fallback(event, safeMessage)).catch(() => {});
      }
    }
  };

  return (event: PlanLifecycleEvent): void => {
    telemetry(event);
    if (!OPERATOR_ALERT_EVENTS.has(event.name)) return;

    const now = clock();
    if (isWithinQuietHours(now, options.quietHoursStart, options.quietHoursEnd, useUtcQuietHours)) {
      return;
    }

    const dedupeKey = `${event.name}:${resolveAlertEntityId(event)}`;
    if (entityCooldownMs > 0) {
      const prev = lastSentByKey.get(dedupeKey);
      if (prev !== undefined && now - prev < entityCooldownMs) {
        return;
      }
    }

    // Prune timestamps outside the rolling global rate window.
    while (recentSentTimestamps.length > 0 && now - recentSentTimestamps[0]! >= rateWindowMs) {
      recentSentTimestamps.shift();
    }

    const rendered = renderOperatorAlertMessage(event);

    if (recentSentTimestamps.length >= maxAlertsPerWindow) {
      digestBuffer.push(rendered);
      lastSentByKey.set(dedupeKey, now);
      return;
    }

    let finalMessage = rendered;
    if (digestBuffer.length > 0) {
      const suppressedCount = digestBuffer.length;
      const preview = digestBuffer.slice(0, 3).join(" | ");
      digestBuffer.length = 0;
      finalMessage = `${rendered} (+${suppressedCount} batched: ${preview})`;
    }

    lastSentByKey.set(dedupeKey, now);
    recentSentTimestamps.push(now);
    deliver(event, finalMessage);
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
  alertSink?: OperatorAlertSink | null;
  alertOptions?: AlertingSinkOptions;
}): PlanTelemetrySink {
  const { telemetrySinks = [], alertSink, alertOptions } = opts;

  let sink: PlanTelemetrySink;
  if (telemetrySinks.length === 0) {
    sink = nullTelemetrySink;
  } else if (telemetrySinks.length === 1) {
    sink = telemetrySinks[0];
  } else {
    sink = createFanoutSink(telemetrySinks);
  }

  if (alertSink || alertOptions?.fallbackWebhookUrl || alertOptions?.fallbackAlertSink) {
    sink = createAlertingSink(sink, alertSink ?? null, alertOptions);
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