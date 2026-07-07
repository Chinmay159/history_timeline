import { useEffect, useMemo, useState } from "react";
import type { EntityPair, HistoricalEvent } from "../types";
import {
  countOverlappingYears,
  formatYear,
  getEntitySide,
  groupEventsByYear,
  passesFilters,
  sortEvents,
} from "../utils";
import { TimelineLegend } from "./TimelineLegend";
import { TimelineMap } from "./TimelineMap";
import { TimelineRow } from "./TimelineRow";

interface TimelineSectionProps {
  events: HistoricalEvent[];
  entities: EntityPair;
  onBlowupEvent?: (event: HistoricalEvent) => void;
  loadingEventKeys?: string[];
  streamMessage?: string | null;
}

export function TimelineSection({
  events,
  entities,
  onBlowupEvent,
  loadingEventKeys,
  streamMessage,
}: TimelineSectionProps) {
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [importanceFilter, setImportanceFilter] = useState("all");
  const [showScrollHint, setShowScrollHint] = useState(true);
  const [hoveredLeftEventKey, setHoveredLeftEventKey] = useState<string | null>(
    null,
  );
  const [hoveredRightEventKey, setHoveredRightEventKey] = useState<
    string | null
  >(null);

  const { displayA, displayB, keyA, keyB } = entities;

  useEffect(() => {
    function onScroll() {
      if (window.scrollY > 100) setShowScrollHint(false);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const filtered = useMemo(
    () =>
      sortEvents(
        events.filter((e) =>
          passesFilters(e, categoryFilter, importanceFilter),
        ),
      ),
    [events, categoryFilter, importanceFilter],
  );

  const { groups, stats } = useMemo(() => {
    const eventsA = filtered.filter(
      (e) => getEntitySide(e.country, keyA, keyB, displayA, displayB) === "a",
    );
    const eventsB = filtered.filter(
      (e) => getEntitySide(e.country, keyA, keyB, displayA, displayB) === "b",
    );
    const grouped = groupEventsByYear(filtered);
    const years = filtered.map((e) => e.year);

    return {
      groups: grouped,
      stats: {
        range:
          years.length > 0
            ? `${formatYear(Math.min(...years))} to ${formatYear(Math.max(...years))}`
            : "",
        count: `${filtered.length} events`,
        overlap: countOverlappingYears(eventsA, eventsB),
      },
    };
  }, [filtered, keyA, keyB, displayA, displayB]);

  const leftEvents = filtered.filter(
    (e) => getEntitySide(e.country, keyA, keyB, displayA, displayB) === "a",
  );
  const rightEvents = filtered.filter(
    (e) => getEntitySide(e.country, keyA, keyB, displayA, displayB) === "b",
  );

  return (
    <section className="timeline-section">
      <div className="timeline-layout">
        <TimelineMap
          entityName={displayA}
          events={leftEvents}
          activeEventKey={hoveredLeftEventKey}
          side="left"
        />

        <div className="timeline-center">
          <div className="timeline-header">
            <div className="timeline-titles">
              <div className="entity-title entity-left">
                <span className="entity-dot entity-dot-left" />
                <h2>{displayA}</h2>
              </div>

              <div className="timeline-controls">
                <div className="filter-group">
                  <label htmlFor="category-filter">Filter</label>
                  <select
                    id="category-filter"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="all">All categories</option>
                    <option value="war">War</option>
                    <option value="politics">Politics</option>
                    <option value="economy">Economy</option>
                    <option value="culture">Culture</option>
                    <option value="technology">Technology</option>
                    <option value="religion">Religion</option>
                    <option value="society">Society</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="filter-group">
                  <label htmlFor="importance-filter">Importance</label>
                  <select
                    id="importance-filter"
                    value={importanceFilter}
                    onChange={(e) => setImportanceFilter(e.target.value)}
                  >
                    <option value="all">All events</option>
                    <option value="major">Major only</option>
                    <option value="medium">Medium &amp; above</option>
                  </select>
                </div>
              </div>

              <div className="entity-title entity-right">
                <span className="entity-dot entity-dot-right" />
                <h2>{displayB}</h2>
              </div>
            </div>

            <div className="timeline-stats">
              <span>{stats.range}</span>
              <span className="stat-divider">·</span>
              <span>{stats.count}</span>
              <span className="stat-divider">·</span>
              <span>
                {stats.overlap} year{stats.overlap !== 1 ? "s" : ""} with
                events in both civilizations
              </span>
            </div>
          </div>

          {groups.length >= 4 && showScrollHint && (
            <div className="timeline-scroll-hint">
              <span>Scroll to explore</span>
              <span className="scroll-arrow">↓</span>
            </div>
          )}

          <div className="timeline-container">
            <div className="timeline-spine" />
            {streamMessage && (
              <p
                style={{
                  textAlign: "center",
                  color: "var(--ink-muted)",
                  padding: "0 3rem 1.5rem",
                }}
              >
                {streamMessage}
              </p>
            )}
            {filtered.length === 0 ? (
              <p
                style={{
                  textAlign: "center",
                  color: "var(--ink-muted)",
                  padding: "3rem",
                }}
              >
                No events match the current filters.
              </p>
            ) : (
              groups.map(([year, yearEvents], index) => {
                const rowLeftEvents = yearEvents.filter(
                  (e) =>
                    getEntitySide(e.country, keyA, keyB, displayA, displayB) ===
                    "a",
                );
                const rowRightEvents = yearEvents.filter(
                  (e) =>
                    getEntitySide(e.country, keyA, keyB, displayA, displayB) ===
                    "b",
                );

                const prevYear = index > 0 ? groups[index - 1][0] : null;
                const yearGap = prevYear !== null ? Math.abs(year - prevYear) : 0;

                return (
            <TimelineRow
                    key={year}
                    year={year}
                    leftEvents={rowLeftEvents}
                    rightEvents={rowRightEvents}
                    index={index}
                    yearGap={yearGap}
                    onBlowupEvent={onBlowupEvent}
                    loadingEventKeys={loadingEventKeys}
                    onHoverEvent={(event, side) => {
                      if (!event) return;
                      const eventKey = `${event.name}-${event.year}`;
                      if (side === "a") setHoveredLeftEventKey(eventKey);
                      if (side === "b") setHoveredRightEventKey(eventKey);
                    }}
                  />
                );
              })
            )}
          </div>

          <TimelineLegend />
        </div>

        <TimelineMap
          entityName={displayB}
          events={rightEvents}
          activeEventKey={hoveredRightEventKey}
          side="right"
        />
      </div>

    </section>
  );
}
