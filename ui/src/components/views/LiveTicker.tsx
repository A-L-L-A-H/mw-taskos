import { useT } from "../../i18n";
import type { ObservatoryTimelineEvent } from "../../types";
import "../../styles/live-ticker.css";

export interface LiveTickerProps {
  readonly events: readonly ObservatoryTimelineEvent[];
  readonly max?: number;
  readonly onSelectTaskCode?: (taskCode: string) => void;
}

const DEFAULT_MAX = 5;

function timeOf(at: string): string {
  const match = /T(\d{2}:\d{2}:\d{2})/.exec(at);
  return match ? match[1] : at.slice(0, 8);
}

function latestEvents(events: readonly ObservatoryTimelineEvent[], limit: number): readonly ObservatoryTimelineEvent[] {
  return [...events]
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, limit);
}

function formatTickerLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed.includes("/") && !trimmed.includes("\\")) return trimmed;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : trimmed;
}

export function LiveTicker({ events, max, onSelectTaskCode }: LiveTickerProps) {
  const t = useT();
  const limit = max ?? DEFAULT_MAX;
  const visible = latestEvents(events, limit);

  return (
    <ol className="obs-ticker" aria-live="polite" aria-label={t("legacy.liveActivity")}>
      <li className="obs-ticker-label" aria-hidden="true">
        Live
      </li>
      {visible.length === 0 ? (
        <li className="obs-ticker-item obs-ticker-empty">{t("legacy.waitingForTheNextEvent")}</li>
      ) : (
        visible.map((event) => (
          <li className="obs-ticker-item" key={event.id} data-kind={event.kind}>
            <time className="obs-ticker-time" dateTime={event.at}>
              {timeOf(event.at)}
            </time>
            <span className="obs-ticker-text" title={event.label}>
              {formatTickerLabel(event.label)}
            </span>
            {event.taskCode ? (
              onSelectTaskCode ? (
                <button
                  type="button"
                  className="obs-ticker-code"
                  style={{ cursor: "pointer", border: "none", font: "inherit" }}
                  onClick={() => onSelectTaskCode(event.taskCode!)}
                  title={`Inspect ${event.taskCode}`}
                >
                  {event.taskCode}
                </button>
              ) : (
                <span className="obs-ticker-code">{event.taskCode}</span>
              )
            ) : null}
          </li>
        ))
      )}
    </ol>
  );
}
