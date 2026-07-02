import type { TimelineResponse, HistoricalEvent } from "./types";

const LOCAL_API_PREFIXES = ["localhost", "127.0.0.1"];
const DEFAULT_PRODUCTION_API_BASE =
  "https://history-timeline-pf7r.onrender.com";

function getApiBaseUrl(): string {
  const envBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
  if (envBaseUrl) return envBaseUrl.replace(/\/$/, "");

  if (typeof window !== "undefined") {
    const { hostname } = window.location;
    if (LOCAL_API_PREFIXES.includes(hostname)) {
      return "";
    }
  }

  return DEFAULT_PRODUCTION_API_BASE;
}

function apiUrl(path: string): string {
  const baseUrl = getApiBaseUrl();
  return baseUrl ? `${baseUrl}${path}` : path;
}

export async function fetchTimeline(
  country1: string,
  country2: string,
): Promise<TimelineResponse> {
  const formData = new FormData();
  formData.append("country_1", country1);
  formData.append("country_2", country2);

  const response = await fetch(apiUrl("/generate_timeline"), {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed (${response.status})`);
  }

  return response.json();
}

export async function blowupEvent(
  eventName: string,
): Promise<{ events: HistoricalEvent[] }> {
  const formData = new FormData();
  formData.append("event", eventName);

  const response = await fetch(apiUrl("/blowup_event"), {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `Request failed (${response.status})`);
  }

  return response.json();
}

export async function geocodeLocation(
  query: string,
): Promise<{ lat: number; lon: number; label: string }> {
  const response = await fetch(
    apiUrl(`/geocode?query=${encodeURIComponent(query)}`),
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `geocode ${response.status} ${response.statusText}: ${text || "no body"}`,
    );
  }

  return response.json();
}
