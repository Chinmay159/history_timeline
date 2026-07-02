import type { Category, HistoricalEvent, Importance } from "./types";

export const CATEGORY_LABELS: Record<Category, string> = {
  war: "War",
  politics: "Politics",
  economy: "Economy",
  culture: "Culture",
  technology: "Technology",
  religion: "Religion",
  society: "Society",
  other: "Other",
};

export const IMPORTANCE_ORDER: Record<Importance, number> = {
  major: 3,
  medium: 2,
  little: 1,
};

export const EXAMPLES = [
  { a: "Roman Empire", b: "Han Dynasty", label: "Roman Empire vs Han Dynasty" },
  { a: "Ottoman Empire", b: "Ming Dynasty", label: "Ottoman vs Ming" },
  { a: "Ancient Egypt", b: "Mesopotamia", label: "Egypt vs Mesopotamia" },
] as const;

export function formatYear(year: number): string {
  if (year < 0) return `${Math.abs(year)} BCE`;
  if (year === 0) return "1 BCE";
  return `${year} CE`;
}

export function formatEventDate(
  dateString: string | null | undefined,
): string | null {
  if (!dateString) return null;
  try {
    // Treat date-only strings as calendar dates, not UTC instants, so they
    // don't shift backward a day in local time zones.
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateString)
      ? new Date(`${dateString}T12:00:00`)
      : new Date(dateString);
    return date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    return null;
  }
}

export function formatYearRange(year: number, endYear?: number | null): string {
  if (endYear != null && endYear !== year) {
    return `${formatYear(year)} – ${formatYear(endYear)}`;
  }
  return formatYear(year);
}

export function displayName(raw: string): string {
  return raw.replace(/_/g, " ");
}

export function titleCaseName(raw: string): string {
  return displayName(raw)
    .split(" ")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function normalizeKey(name: string): string {
  return name.trim().replace(/\s+/g, "_");
}

export function getEntitySide(
  eventCountry: string,
  keyA: string,
  keyB: string,
  displayA: string,
  displayB: string,
): "a" | "b" {
  const normalized = normalizeKey(eventCountry);
  if (normalized === keyA || eventCountry === keyA) return "a";
  if (normalized === keyB || eventCountry === keyB) return "b";

  const display = displayName(eventCountry).toLowerCase();
  if (display === displayA.toLowerCase()) return "a";
  if (display === displayB.toLowerCase()) return "b";
  return "a";
}

export function passesFilters(
  event: HistoricalEvent,
  category: string,
  importance: string,
): boolean {
  if (category !== "all" && event.category !== category) return false;
  if (importance === "major" && event.importance !== "major") return false;
  if (importance === "medium" && IMPORTANCE_ORDER[event.importance] < 2)
    return false;
  return true;
}

export function sortEvents(events: HistoricalEvent[]): HistoricalEvent[] {
  return [...events].sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    return IMPORTANCE_ORDER[b.importance] - IMPORTANCE_ORDER[a.importance];
  });
}

export function groupEventsByYear(
  events: HistoricalEvent[],
): [number, HistoricalEvent[]][] {
  const groups = new Map<number, HistoricalEvent[]>();
  for (const event of events) {
    const existing = groups.get(event.year) ?? [];
    existing.push(event);
    groups.set(event.year, existing);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b);
}

export function countOverlappingYears(
  eventsA: HistoricalEvent[],
  eventsB: HistoricalEvent[],
): number {
  const yearsA = new Set(eventsA.map((e) => e.year));
  let overlap = 0;
  for (const y of eventsB.map((e) => e.year)) {
    if (yearsA.has(y)) overlap++;
  }
  return overlap;
}

export interface MapPoint {
  lat: number;
  lon: number;
  label: string;
  key: string;
}

export interface MapFocus {
  center: [number, number];
  zoom: number;
}

export const DEFAULT_ENTITY_CENTERS: Record<string, MapFocus> = {
  "roman empire": { center: [41.9, 12.5], zoom: 4 },
  "han dynasty": { center: [34.3, 108.9], zoom: 4 },
  "ottoman empire": { center: [39.0, 35.0], zoom: 4 },
  "ming dynasty": { center: [34.5, 108.0], zoom: 4 },
  "ancient egypt": { center: [26.8, 30.8], zoom: 5 },
  mesopotamia: { center: [33.0, 44.0], zoom: 5 },
  india: { center: [22.5, 79.0], zoom: 4 },
  france: { center: [46.2, 2.2], zoom: 5 },
  usa: { center: [39.8, -98.6], zoom: 4 },
  "united states": { center: [39.8, -98.6], zoom: 4 },
  "british empire": { center: [54.0, -2.0], zoom: 3 },
};

export function getDefaultMapFocus(entityName: string): MapFocus {
  const key = entityName.trim().toLowerCase();
  return DEFAULT_ENTITY_CENTERS[key] ?? { center: [20, 0], zoom: 4 };
}

export function getEventLocationKey(event: HistoricalEvent): string | null {
  if (
    typeof event.latitude === "number" &&
    typeof event.longitude === "number" &&
    Number.isFinite(event.latitude) &&
    Number.isFinite(event.longitude)
  ) {
    return `${event.latitude.toFixed(4)},${event.longitude.toFixed(4)}`;
  }

  if (event.location?.trim()) {
    return event.location.trim().toLowerCase();
  }

  return null;
}
