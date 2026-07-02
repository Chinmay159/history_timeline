import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { HistoricalEvent } from "../types";
import { geocodeLocation } from "../api";
import {
  getDefaultMapFocus,
  getEventLocationKey,
  type MapPoint,
} from "../utils";

interface TimelineMapProps {
  entityName: string;
  events: HistoricalEvent[];
  activeEventKey?: string | null;
  side: "left" | "right";
}

type GeoResult = {
  point: MapPoint;
  source: "event" | "location" | "default";
};

const tileUrl =
  "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

const tileAttribution =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function TimelineMap({
  entityName,
  events,
  activeEventKey,
  side,
}: TimelineMapProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const geocodeCacheRef = useRef(new Map<string, { lat: number; lon: number; label: string }>());
  const requestSeqRef = useRef(0);
  const lastResolvedPointRef = useRef<MapPoint | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [activePoint, setActivePoint] = useState<GeoResult | null>(null);

  const defaultFocus = useMemo(() => getDefaultMapFocus(entityName), [entityName]);

  const locationIndex = useMemo(() => {
    const deduped = new Map<string, HistoricalEvent>();
    for (const event of events) {
      const key = getEventLocationKey(event);
      if (!key) continue;
      if (!deduped.has(key)) deduped.set(key, event);
    }
    return deduped;
  }, [events]);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    const map = L.map(mapRef.current, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      dragging: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
    });

    L.tileLayer(tileUrl, {
      attribution: tileAttribution,
      className: "timeline-map-layer",
    }).addTo(map);

    map.setView(defaultFocus.center, defaultFocus.zoom);
    mapInstanceRef.current = map;
    setMapReady(true);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      setMapReady(false);
    };
  }, [defaultFocus.center, defaultFocus.zoom]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const requestSeq = ++requestSeqRef.current;

    function commitPoint(point: MapPoint, source: GeoResult["source"]) {
      lastResolvedPointRef.current = point;
      setActivePoint({ point, source });
    }

    async function resolveActive() {
      if (!activeEventKey) {
        return;
      }

      const event = events.find(
        (candidate) => `${candidate.name}-${candidate.year}` === activeEventKey,
      );

      if (!event) return;

      if (
        typeof event.latitude === "number" &&
        typeof event.longitude === "number" &&
        Number.isFinite(event.latitude) &&
        Number.isFinite(event.longitude)
      ) {
        commitPoint(
          {
            lat: event.latitude,
            lon: event.longitude,
            label: event.location ?? event.name,
            key: `${event.latitude.toFixed(4)},${event.longitude.toFixed(4)}`,
          },
          "event",
        );
        return;
      }

      const location = event.location?.trim();
      if (!location) {
        const fallbackPoint: MapPoint = {
          lat: defaultFocus.center[0],
          lon: defaultFocus.center[1],
          label: event.name,
          key: `default:${event.name}-${event.year}`,
        };
        console.debug("[TimelineMap] Missing event location; using default focus", {
          side,
          event: event.name,
          year: event.year,
        });
        commitPoint(fallbackPoint, "default");
        return;
      }

      const cached = locationIndex.get(location.toLowerCase());
      const query = cached?.location?.trim() ?? location;
      const cachedGeocode = geocodeCacheRef.current.get(query.toLowerCase());
      if (cachedGeocode) {
        if (requestSeq === requestSeqRef.current && !cancelled) {
          commitPoint(
            {
              lat: cachedGeocode.lat,
              lon: cachedGeocode.lon,
              label: cachedGeocode.label,
              key: query.toLowerCase(),
            },
            "location",
          );
        }
        return;
      }

      let geocoded: { lat: number; lon: number; label: string } | null = null;
      try {
        geocoded = await geocodeLocation(query);
      } catch (error) {
        geocoded = null;
        console.warn("[TimelineMap] /geocode request failed", {
          side,
          event: event.name,
          location,
          query,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (cancelled || requestSeq !== requestSeqRef.current) return;

      if (geocoded) {
        geocodeCacheRef.current.set(query.toLowerCase(), geocoded);
        commitPoint(
          {
            lat: geocoded.lat,
            lon: geocoded.lon,
            label: geocoded.label,
            key: location.toLowerCase(),
          },
          "location",
        );
        return;
      }

      console.warn("[TimelineMap] Could not geocode hover location; keeping last point if available", {
        side,
        event: event.name,
        location,
        query,
      });

      if (lastResolvedPointRef.current) {
        return;
      }

      commitPoint(
        {
          lat: defaultFocus.center[0],
          lon: defaultFocus.center[1],
          label: entityName,
          key: `default:${entityName}`,
        },
        "default",
      );
    }

    resolveActive();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeEventKey, defaultFocus.center, entityName, events, locationIndex]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const point = activePoint?.point;
    if (!map || !mapReady || !point) return;

    const latLng = L.latLng(point.lat, point.lon);
    const zoom = point.key.startsWith("default:")
      ? defaultFocus.zoom
      : Math.max(defaultFocus.zoom + 1, 5);

    map.stop();
    map.invalidateSize();
    map.setView(latLng, zoom, {
      animate: true,
      duration: 0.45,
    });

    if (markerRef.current) {
      markerRef.current.setLatLng(latLng);
    } else {
      markerRef.current = L.marker(latLng, {
        interactive: false,
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: "timeline-map-pin",
          html: '<div class="timeline-map-pin-wrap"><span class="timeline-map-pin-dot"></span><span class="timeline-map-pin-pulse"></span></div>',
          iconSize: [24, 24],
          iconAnchor: [12, 24],
        }),
      }).addTo(map);
    }

    markerRef.current.bindTooltip(point.label, {
      direction: side === "left" ? "right" : "left",
      opacity: 0.9,
      sticky: true,
      className: "timeline-map-tooltip",
    });
  }, [activePoint, defaultFocus.zoom, mapReady, side]);

  const panel = (
    <aside className={`timeline-map-panel timeline-map-panel-${side}`}>
      <div className="timeline-map-shell">
        <div className="timeline-map-header">
          <span className="timeline-map-kicker">Map</span>
          <h3>{entityName}</h3>
        </div>
        <div className="timeline-map" ref={mapRef} />
        <div className="timeline-map-caption">
          Hover an event to focus the map
        </div>
      </div>
    </aside>
  );

  if (typeof document === "undefined") return panel;
  return createPortal(panel, document.body);
}
