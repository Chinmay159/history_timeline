import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { HistoricalEvent } from "../types";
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

async function geocodeLocation(query: string, signal?: AbortSignal) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");

  const response = await fetch(url.toString(), {
    signal,
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) return null;
  const data = (await response.json()) as Array<{
    lat: string;
    lon: string;
    display_name: string;
  }>;

  const first = data[0];
  if (!first) return null;

  return {
    lat: Number(first.lat),
    lon: Number(first.lon),
    label: first.display_name,
  };
}

export function TimelineMap({
  entityName,
  events,
  activeEventKey,
  side,
}: TimelineMapProps) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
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
      tap: false,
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
        setActivePoint({
          point: {
            lat: event.latitude,
            lon: event.longitude,
            label: event.location ?? event.name,
            key: `${event.latitude.toFixed(4)},${event.longitude.toFixed(4)}`,
          },
          source: "event",
        });
        return;
      }

      const location = event.location?.trim();
      if (!location) {
        setActivePoint({
          point: {
            lat: defaultFocus.center[0],
            lon: defaultFocus.center[1],
            label: entityName,
            key: `default:${entityName}`,
          },
          source: "default",
        });
        return;
      }

      const cached = locationIndex.get(location.toLowerCase());
      const query = cached?.location?.trim() ?? location;
      const geocoded = await geocodeLocation(query, controller.signal);

      if (cancelled) return;

      if (geocoded) {
        setActivePoint({
          point: {
            lat: geocoded.lat,
            lon: geocoded.lon,
            label: geocoded.label,
            key: location.toLowerCase(),
          },
          source: "location",
        });
        return;
      }

      setActivePoint({
        point: {
          lat: defaultFocus.center[0],
          lon: defaultFocus.center[1],
          label: entityName,
          key: `default:${entityName}`,
        },
        source: "default",
      });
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
    map.flyTo(latLng, point.key.startsWith("default:") ? defaultFocus.zoom : Math.max(map.getZoom(), 5), {
      animate: true,
      duration: 0.9,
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
