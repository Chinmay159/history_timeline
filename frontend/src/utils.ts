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
