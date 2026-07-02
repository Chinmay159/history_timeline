import type { HistoricalEvent } from "../types";
import {
  CATEGORY_LABELS,
  formatEventDate,
  formatYearRange,
  titleCaseName,
} from "../utils";

interface EventCardProps {
  event: HistoricalEvent;
  side: "a" | "b";
  onBlowupEvent?: (event: HistoricalEvent) => void;
  onHoverEvent?: (event: HistoricalEvent | null, side: "a" | "b") => void;
  isLoading?: boolean;
  revealDelay?: number;
}

export function EventCard({
  event,
  side,
  onBlowupEvent,
  onHoverEvent,
  isLoading,
  revealDelay = 0,
}: EventCardProps) {
  const catLabel = CATEGORY_LABELS[event.category] ?? event.category;
  const formattedDate = formatEventDate(event.event_date);

  const handleBlowup = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onBlowupEvent) {
      onBlowupEvent(event);
    }
  };

  const handleMouseEnter = () => onHoverEvent?.(event, side);

  if (isLoading) {
    return (
      <article className={`event-card skeleton entity-${side}`}>
        <div className="skeleton-line title" />
        <div className="skeleton-line badge" />
        <div className="skeleton-line text" />
        <div className="skeleton-line text short" />
      </article>
    );
  }

  const isCircularOrDuplicate = (e: HistoricalEvent): boolean => {
    let current = e.main_event;
    const nameLower = e.name.toLowerCase().trim();
    while (current) {
      if (current.name.toLowerCase().trim() === nameLower) {
        return true;
      }
      current = current.main_event;
    }
    return false;
  };

  const canDigDeeper = event.expandable && onBlowupEvent && !isCircularOrDuplicate(event);

  return (
    <article
      className={`event-card entity-${side}${event.main_event ? " sub-event" : ""}`}
      style={{
        animationDelay: `${revealDelay}s`,
      }}
      onMouseEnter={handleMouseEnter}
    >
      {event.main_event && (
        <div className="sub-event-banner" title={`Sub-event of: ${event.main_event.name}`}>
          <span>Part of: <strong>{event.main_event.name}</strong></span>
        </div>
      )}
      <div className="event-card-header">
        <h3 className="event-name">{event.name}</h3>
        <div className="event-badges">
          <span className={`badge badge-category cat-${event.category}`}>
            {catLabel}
          </span>
          <span className={`badge badge-importance-${event.importance}`}>
            {event.importance}
          </span>
        </div>
      </div>
      <div className="event-country" aria-label={`Belongs to ${event.country}`}>
        <span className="event-country-label">Country:</span>
        <span className="event-country-value"><strong>{titleCaseName(event.country)}</strong></span>
      </div>
      <p className="event-description">{event.description}</p>
      <div className="event-meta">
        {formattedDate ? (
          <span>
            <strong>{formattedDate}</strong>
          </span>
        ) : (
          <>
            {event.end_year != null && event.end_year !== event.year && (
              <span className="event-duration">
                {formatYearRange(event.year, event.end_year)}
              </span>
            )}
            {event.end_year == null && (
              <span className="event-duration">
                {formatYearRange(event.year, event.end_year)}
              </span>
            )}
          </>
        )}
        {event.location && <span>📍 {event.location}</span>}
      </div>
      {canDigDeeper && (
        <button 
          className="btn-dig-deeper" 
          onClick={handleBlowup}
          aria-label={`Dig deeper into ${event.name}`}
        >
          <span>Dig Deeper</span>
          <span className="btn-icon">→</span>
        </button>
      )}
    </article>
  );
}
