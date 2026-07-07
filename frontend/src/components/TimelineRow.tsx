import type { HistoricalEvent } from "../types";
import { EventCard } from "./EventCard";

interface TimelineRowProps {
  year: number;
  leftEvents: HistoricalEvent[];
  rightEvents: HistoricalEvent[];
  index: number;
  yearGap?: number;
  onBlowupEvent?: (event: HistoricalEvent) => void;
  loadingEventKeys?: string[];
  onHoverEvent?: (event: HistoricalEvent | null, side: "a" | "b") => void;
}

export function TimelineRow({
  year,
  leftEvents,
  rightEvents,
  index,
  yearGap,
  onBlowupEvent,
  loadingEventKeys,
  onHoverEvent,
}: TimelineRowProps) {
  const isOverlap = leftEvents.length > 0 && rightEvents.length > 0;
  const era = year < 0 ? "BCE" : "CE";

  // Convert year gap to pixels: 1 year = 0.3px, minimum 0.5rem gap, maximum 300px
  const MAX_GAP_PIXELS = 300;
  const calculatedGap = yearGap ? Math.max(yearGap * 0.3, 8) : 0;
  const gapPixels = Math.min(calculatedGap, MAX_GAP_PIXELS);

  return (
    <div
      className={`timeline-row${isOverlap ? " overlap-row" : ""}`}
      style={{
        animationDelay: `${Math.min(index * 0.03, 1.5)}s`,
        marginTop: gapPixels ? `${gapPixels}px` : undefined,
      }}
    >
      <div className="events-col left">
        {leftEvents.map((event, eventIndex) => (
          <EventCard
            key={`${event.name}-${event.year}`}
            event={event}
            side="a"
            onBlowupEvent={onBlowupEvent}
            onHoverEvent={onHoverEvent}
            isLoading={loadingEventKeys?.includes(`${event.name}-${event.year}`)}
            revealDelay={Math.min(index * 0.03 + eventIndex * 0.04, 1.5)}
          />
        ))}
      </div>

      <div className="year-marker">
        <span className="year-label">{year < 0 ? Math.abs(year) : year}</span>
        <span className="year-era">{era}</span>
      </div>

      <div className="events-col right">
        {rightEvents.map((event, eventIndex) => (
          <EventCard
            key={`${event.name}-${event.year}`}
            event={event}
            side="b"
            onBlowupEvent={onBlowupEvent}
            onHoverEvent={onHoverEvent}
            isLoading={loadingEventKeys?.includes(`${event.name}-${event.year}`)}
            revealDelay={Math.min(index * 0.03 + eventIndex * 0.04 + 0.04, 1.5)}
          />
        ))}
      </div>
    </div>
  );
}
