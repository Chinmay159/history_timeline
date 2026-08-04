import { useCallback, useEffect, useRef, useState } from "react";
import { blowupEvent, streamTimeline, trackSiteVisit } from "./api";
import { ErrorSection } from "./components/ErrorSection";
import { Header } from "./components/Header";
import { LoadingSection } from "./components/LoadingSection";
import { SearchSection } from "./components/SearchSection";
import { TimelineSection } from "./components/TimelineSection";
import type { EntityPair, HistoricalEvent, View } from "./types";
import { normalizeKey } from "./utils";
import "./App.css";

function App() {
  const [view, setView] = useState<View>("search");
  const [events, setEvents] = useState<HistoricalEvent[]>([]);
  const [entities, setEntities] = useState<EntityPair | null>(null);
  const [streamMessage, setStreamMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [loadingEventKeys, setLoadingEventKeys] = useState<string[]>([]);
  const hasReceivedStreamEvent = useRef(false);

  useEffect(() => {
    void trackSiteVisit();
  }, []);

  const handleCompare = useCallback(
    async (country1: string, country2: string) => {
      const displayA = country1.trim();
      const displayB = country2.trim();

      setIsLoading(true);
      setStreamMessage("Starting generation…");
      setErrorMessage("");
      setLoadingEventKeys([]);
      hasReceivedStreamEvent.current = false;
      setEvents([]);
      setEntities({
        displayA,
        displayB,
        keyA: normalizeKey(displayA),
        keyB: normalizeKey(displayB),
      });
      setView("loading");

      const controller = new AbortController();

      try {
        await streamTimeline(
          displayA,
          displayB,
          {
            onStatus: (status) => {
              if (status.phase === "cached") {
                setStreamMessage("Loaded from cache.");
              } else if (status.phase === "validating") {
                setStreamMessage("Validating entities…");
              } else if (status.phase === "generating") {
                setStreamMessage("Generating events…");
              }
            },
            onEvent: (event) => {
              hasReceivedStreamEvent.current = true;
              setEvents((prev) => {
                const next = [...prev, event];
                next.sort((a, b) => a.year - b.year);
                return next;
              });
              setStreamMessage("Generating events…");
              setView("timeline");
              window.scrollTo({ top: 0, behavior: "smooth" });
            },
            onDone: () => {
              setStreamMessage("");
              setIsLoading(false);
              if (!hasReceivedStreamEvent.current) {
                setErrorMessage(
                  "No events were returned. Try different entity names that match Wikipedia article titles.",
                );
                setView("error");
              }
            },
            onError: (message) => {
              setStreamMessage("");
              setIsLoading(false);
              setErrorMessage(message);
              setView("error");
            },
          },
          controller.signal,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrorMessage(
          err instanceof Error ? err.message : "An unexpected error occurred.",
        );
        setView("error");
        setIsLoading(false);
      } finally {
        setIsLoading(false);
      }
    },
    [],
  );

  const handleBlowupEvent = useCallback(
    (event: HistoricalEvent) => {
      const eventIndex = events.findIndex(
        (e) => e.name === event.name && e.year === event.year,
      );

      if (eventIndex === -1) {
        setErrorMessage("Event not found in timeline.");
        return;
      }

      const eventKey = `${event.name}-${event.year}`;
      setLoadingEventKeys((prev) =>
        prev.includes(eventKey) ? prev : [...prev, eventKey],
      );
      setIsLoading(true);
      setStreamMessage(`Digging deeper into ${event.name}…`);

      (async () => {
        try {
          const data = await blowupEvent(event.name);
          const newEvents = data.events ?? [];

          if (newEvents.length === 0) {
            throw new Error(`No events found for ${event.name}.`);
          }

          // Replace the blown-up event with the new events
          setEvents((prevEvents) => {
            const updated = [...prevEvents];
            // Remove the original event at the index
            updated.splice(eventIndex, 1);

            // Map each new event to use the parent's country and link to the main event
            const mappedNewEvents = newEvents.map((ne) => ({
              ...ne,
              country: event.country,
              main_event: ne.main_event || event,
              expandable: ne.expandable,
            }));

            // Avoid duplicate events already in the timeline (including the parent and its ancestors)
            const existingNames = new Set(
              updated.map((e) => e.name.toLowerCase().trim()),
            );
            existingNames.add(event.name.toLowerCase().trim());

            let currentParent = event.main_event;
            while (currentParent) {
              existingNames.add(currentParent.name.toLowerCase().trim());
              currentParent = currentParent.main_event;
            }

            const uniqueNewEvents = mappedNewEvents.filter(
              (ne) => !existingNames.has(ne.name.toLowerCase().trim()),
            );

            // Insert the new events at that position
            updated.splice(eventIndex, 0, ...uniqueNewEvents);
            return updated;
          });
        } catch (err) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "An unexpected error occurred.",
          );
        } finally {
          setLoadingEventKeys((prev) =>
            prev.filter((key) => key !== eventKey),
          );
          setStreamMessage("");
          setIsLoading(false);
        }
      })();
    },
    [events],
  );

  function handleNewComparison() {
    setEvents([]);
    setEntities(null);
    setLoadingEventKeys([]);
    setStreamMessage("");
    setIsLoading(false);
    hasReceivedStreamEvent.current = false;
    setView("search");
  }

  return (
    <>
      <div className="grain" aria-hidden="true" />
      <Header onLogoClick={handleNewComparison} />

      <main>
        {view === "search" && (
          <SearchSection onCompare={handleCompare} isLoading={isLoading} />
        )}
        {view === "loading" && <LoadingSection message={streamMessage} />}
        {view === "error" && (
          <ErrorSection
            message={errorMessage}
            onRetry={() => setView("search")}
          />
        )}
        {view === "timeline" && entities && (
          <TimelineSection
            events={events}
            entities={entities}
            onBlowupEvent={handleBlowupEvent}
            loadingEventKeys={loadingEventKeys}
            streamMessage={streamMessage}
          />
        )}
      </main>

      <footer className="site-footer">
        <p>
          Events sourced from Wikipedia via AI extraction. Verify important
          dates independently.
        </p>
      </footer>
    </>
  );
}

export default App;
