export type Category =
  | "war"
  | "politics"
  | "economy"
  | "culture"
  | "technology"
  | "religion"
  | "society"
  | "other";

export type Importance = "little" | "medium" | "major";

export interface HistoricalEvent {
  name: string;
  year: number;
  end_year?: number | null;
  country: string;
  category: Category;
  description: string;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  importance: Importance;
  event_date?: string | null;
  expandable: boolean;
  main_event: HistoricalEvent | null;
}

export interface TimelineResponse {
  events: HistoricalEvent[];
}

export type View = "search" | "loading" | "error" | "timeline";

export type TimelinePhase = "idle" | "loading" | "streaming" | "ready";

export interface EntityPair {
  displayA: string;
  displayB: string;
  keyA: string;
  keyB: string;
}
