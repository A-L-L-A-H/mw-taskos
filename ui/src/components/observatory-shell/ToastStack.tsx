import type { Toast } from "./constants";

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: readonly Toast[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="obs-toast-container" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`obs-toast obs-toast-${toast.variant}`}
          role="alert"
          aria-live="polite"
        >
          <span>{toast.message}</span>
          <button
            className="obs-toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
