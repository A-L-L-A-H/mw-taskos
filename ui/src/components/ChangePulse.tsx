import { useEffect, useState, type ReactNode } from "react";
import "../styles/change-pulse.css";

export interface ChangePulseProps {
  readonly changed: boolean;
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * Wraps a surface and replays a single outline pulse whenever `changed` flips
 * to true. The pulse is driven by the `data-pulse` attribute so the animation
 * restarts only when the state actually transitions.
 */
export function ChangePulse({ changed, children, className }: ChangePulseProps) {
  const [pulseCount, setPulseCount] = useState(0);

  useEffect(() => {
    if (changed) setPulseCount((count) => count + 1);
  }, [changed]);

  return (
    <div
      className={className ? `obs-change-pulse ${className}` : "obs-change-pulse"}
      data-changed={changed ? "true" : "false"}
      data-pulse={changed ? "on" : "off"}
      data-pulse-count={pulseCount}
    >
      {children}
    </div>
  );
}

export interface SkeletonRowsProps {
  readonly rows?: number;
  readonly label?: string;
}

export function SkeletonRows({ rows, label }: SkeletonRowsProps) {
  const count = Math.max(1, rows ?? 3);
  return (
    <div className="obs-skeleton" aria-busy="true" aria-label={label ?? "Loading"}>
      {Array.from({ length: count }, (_, index) => (
        <div className="obs-skeleton-row" key={index} />
      ))}
    </div>
  );
}
