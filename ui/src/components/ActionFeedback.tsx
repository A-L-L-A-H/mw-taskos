import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@moonwitness/ui/components/alert";
import { Button } from "@moonwitness/ui/components/button";
import { useI18n, useT } from "../i18n";
import {
  BoundaryRuleIcon,
  ChalkboardIcon,
  CrayonNibIcon,
  StarStampIcon,
} from "./CrayonIcons";

interface ActionFeedbackProps {
  isOpen: boolean;
  onClose: () => void;
  message: string;
  variant?: "default" | "info" | "success" | "warning" | "destructive";
  actionLabel?: string;
  onAction?: () => void;
}

export function ActionFeedback({
  isOpen,
  onClose,
  message,
  variant = "info",
  actionLabel,
  onAction,
}: ActionFeedbackProps) {
  const t = useT();
  if (!isOpen) return null;

  return (
    <Alert variant={variant} onDismiss={onClose}>
      <AlertTitle>{t("app.name")}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
      {actionLabel && onAction ? (
        <Button size="sm" variant="outline" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </Alert>
  );
}

interface ToastContainerProps {
  toasts: Array<{
    id: string;
    message: string;
    variant: "default" | "info" | "success" | "warning" | "destructive";
    duration?: number;
  }>;
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  const t = useT();
  if (toasts.length === 0) return null;

  return (
    <div className="obs-toast-container" role="region" aria-live="polite" aria-label={t("settings.notifications.title")}>
      {toasts.map((toast) => (
        <Alert
          key={toast.id}
          variant={toast.variant}
          onDismiss={() => onDismiss(toast.id)}
        >
          {toast.message}
        </Alert>
      ))}
    </div>
  );
}

interface NextActionBarProps {
  nextAction: {
    label: string;
    reason: string;
    kind: string;
    target?: string;
  } | null;
  onInspect: () => void;
  onClaim: () => void;
  onVerify: () => void;
  onRecover: () => void;
}

export function NextActionBar({
  nextAction,
  onInspect,
  onClaim,
  onVerify,
  onRecover,
}: NextActionBarProps) {
  const t = useT();
  if (!nextAction) return null;

  const isRecover = nextAction.kind === "recover";
  const isInspect = nextAction.kind === "inspect";
  const isClaim = nextAction.kind === "claim";
  const isVerify = nextAction.kind === "verify";

  return (
    <section className="obs-next-action-bar" aria-label={t("feedback.nextSteps")}>
      <div className="obs-next-action-content">
        <span className="obs-eyebrow">{t("feedback.nextSteps")}</span>
        <strong>{nextAction.label}</strong>
        <span className="obs-card-meta">{nextAction.reason}</span>
      </div>
      <div className="obs-next-action-buttons" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {isRecover && (
          <Button
            variant="destructive"
            size="sm"
            onClick={onRecover}
            aria-label={`${t("leases.reap")}: ${nextAction.reason}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <ChalkboardIcon size={14} />
            {t("leases.reap")}
          </Button>
        )}
        {isInspect && (
          <Button
            variant="default"
            size="sm"
            onClick={onInspect}
            aria-label={`${t("common.details")}: ${nextAction.reason}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <BoundaryRuleIcon size={14} />
            {t("common.details")}
          </Button>
        )}
        {isClaim && (
          <Button
            variant="default"
            size="sm"
            onClick={onClaim}
            aria-label={`${t("common.task")}: ${nextAction.reason}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <CrayonNibIcon size={14} />
            {t("workboard.newPage")}
          </Button>
        )}
        {isVerify && (
          <Button
            variant="outline"
            size="sm"
            onClick={onVerify}
            aria-label={`${t("common.proof")}: ${nextAction.reason}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <StarStampIcon size={14} />
            {t("common.proof")}
          </Button>
        )}
        {!isRecover && !isInspect && !isClaim && !isVerify && (
          <span className="obs-action-kind">{nextAction.kind}</span>
        )}
      </div>
    </section>
  );
}

interface FetchStatusProps {
  sseState: "connecting" | "live" | "reconnecting" | "offline";
  lastSnapshotTime: string | null;
  onRetry: () => void;
}

export function FetchStatus({
  sseState,
  lastSnapshotTime,
  onRetry,
}: FetchStatusProps) {
  const t = useT();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  const isStale = lastSnapshotTime ? nowMs - new Date(lastSnapshotTime).getTime() > 30000 : false;

  if (sseState === "live" && !isStale) return null;

  return (
    <div className={`obs-fetch-status ${sseState}`} role="status" aria-live="polite">
      <span className="obs-fetch-status-icon">
        {sseState === "connecting" && "⟳"}
        {sseState === "reconnecting" && "⟳"}
        {sseState === "offline" && "✕"}
        {isStale && "⚠"}
      </span>
      <span className="obs-fetch-status-text">
        {sseState === "connecting" && t("app.loading")}
        {sseState === "reconnecting" && t("feedback.reconnecting")}
        {sseState === "offline" && t("header.connection.offline")}
        {isStale && sseState === "live" && t("feedback.reconnecting")}
      </span>
      {(sseState === "offline" || sseState === "reconnecting" || isStale) && (
        <Button size="xs" variant="outline" onClick={onRetry} aria-label={t("app.retry")}>
          {t("app.retry")}
        </Button>
      )}
    </div>
  );
}

interface GlobalErrorState {
  snapshot?: Error;
  registry?: Error;
  ai?: Error;
}

interface ErrorStateProps {
  errors: GlobalErrorState;
  onDismiss: (key: keyof GlobalErrorState) => void;
  onRetrySnapshot?: () => void;
  onRetryRegistry?: () => void;
  onRetryAi?: () => void;
}

function canRetry(key: keyof GlobalErrorState): boolean {
  return key === "snapshot" || key === "registry" || key === "ai";
}

function retryHandler(
  key: keyof GlobalErrorState,
  onRetrySnapshot?: () => void,
  onRetryRegistry?: () => void,
  onRetryAi?: () => void,
): (() => void) | undefined {
  if (key === "snapshot") return onRetrySnapshot;
  if (key === "registry") return onRetryRegistry;
  return onRetryAi;
}

export function ErrorState({
  errors,
  onDismiss,
  onRetrySnapshot,
  onRetryRegistry,
  onRetryAi,
}: ErrorStateProps) {
  const t = useT();
  const errorEntries = Object.entries(errors).filter(([, err]) => err != null) as [keyof GlobalErrorState, Error][];

  if (errorEntries.length === 0) return null;

  const errorKeyMap = {
    snapshot: "feedback.error.snapshot",
    registry: "feedback.error.registry",
    ai: "feedback.error.ai",
  } as const;

  return (
    <div className="obs-error-state" role="alert" aria-live="assertive">
      {errorEntries.map(([key, error]) => {
        const retry = retryHandler(key, onRetrySnapshot, onRetryRegistry, onRetryAi);
        return (
          <Alert
            key={key}
            variant="destructive"
            onDismiss={() => onDismiss(key)}
          >
            <AlertTitle>{t(errorKeyMap[key])}</AlertTitle>
            <AlertDescription>
              <pre style={{ fontSize: "0.75rem", maxHeight: "120px", overflow: "auto" }}>{error.message}</pre>
            </AlertDescription>
            {canRetry(key) && retry && (
              <Button size="sm" variant="outline" onClick={retry}>
                {t("app.retry")}
              </Button>
            )}
          </Alert>
        );
      })}
    </div>
  );
}

export function useGlobalState() {
  const toastsApi = useToasts();
  const errorsApi = useErrors();
  return {
    toasts: toastsApi.toasts,
    showToast: toastsApi.showToast,
    dismissToast: toastsApi.dismissToast,
    errors: errorsApi.errors,
    setError: errorsApi.setError,
    dismissError: errorsApi.dismissError,
    clearErrors: errorsApi.clearErrors,
  };
}

interface ToastRecord {
  readonly id: string;
  readonly message: string;
  readonly variant: "default" | "info" | "success" | "warning" | "destructive";
  readonly duration?: number;
}

function useToasts() {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);

  const showToast = useCallback((
    message: string,
    variant: "default" | "info" | "success" | "warning" | "destructive" = "info",
    duration?: number
  ) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setToasts((prev) => [...prev, { id, message, variant, duration }]);
    if (duration !== 0) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration || 5000);
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, showToast, dismissToast };
}

function useErrors() {
  const [errors, setErrors] = useState<GlobalErrorState>({});

  const setError = useCallback(<K extends keyof GlobalErrorState>(key: K, error: Error | null) => {
    setErrors((prev) => ({ ...prev, [key]: error ?? undefined }));
  }, []);

  const dismissError = useCallback(<K extends keyof GlobalErrorState>(key: K) => {
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }, []);

  const clearErrors = useCallback(() => {
    setErrors({});
  }, []);

  return { errors, setError, dismissError, clearErrors };
}

export function useFocusMode() {
  const [isFocusMode, setIsFocusMode] = useState(() => {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem("mw-obs-focus-mode") === "true";
    }
    return false;
  });

  const toggleFocusMode = useCallback(() => {
    setIsFocusMode((prev) => {
      const next = !prev;
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("mw-obs-focus-mode", String(next));
      }
      return next;
    });
  }, []);

  return { isFocusMode, toggleFocusMode };
}