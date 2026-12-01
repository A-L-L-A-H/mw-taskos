import type { ObservatoryTimelineEvent } from "../../types";
import "../../styles/live-ticker.css";

export interface LiveTickerProps {
  readonly events: readonly ObservatoryTimelineEvent[];
  readonly max?: number;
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

export function LiveTicker({ events, max }: LiveTickerProps) {
  const limit = max ?? DEFAULT_MAX;
  const visible = latestEvents(events, limit);

  return (
    <ol className="obs-ticker" aria-live="polite" aria-label="Live activity">
      <li className="obs-ticker-label" aria-hidden="true">
        Live
      </li>
      {visible.length === 0 ? (
        <li className="obs-ticker-item obs-ticker-empty">Waiting for the next event</li>
      ) : (
        visible.map((event) => (
          <li className="obs-ticker-item" key={event.id} data-kind={event.kind}>
            <time className="obs-ticker-time" dateTime={event.at}>
              {timeOf(event.at)}
            </time>
            <span className="obs-ticker-text">{event.label}</span>
            {event.taskCode ? <span className="obs-ticker-code">{event.taskCode}</span> : null}
          </li>
        ))
      )}
    </ol>
  );
}
