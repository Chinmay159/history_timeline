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

export async function streamTimeline(
  country1: string,
  country2: string,
  handlers: {
    onStatus?: (status: { phase?: string; cached?: boolean }) => void;
    onEvent?: (event: HistoricalEvent) => void;
    onDone?: (payload: { cached?: boolean }) => void;
    onError?: (message: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  const formData = new FormData();
  formData.append("country_1", country1);
  formData.append("country_2", country2);

  const response = await fetch(apiUrl("/generate_timeline_stream"), {
    method: "POST",
    body: formData,
    signal,
  });

  if (!response.ok || !response.body) {
    const text = await response.text();
    throw new Error(text || `Request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const flushMessage = (message: string) => {
    const lines = message
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);

    let eventType = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;

    const payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    if (eventType === "status") {
      handlers.onStatus?.(payload as { phase?: string; cached?: boolean });
      return;
    }
    if (eventType === "event") {
      handlers.onEvent?.(payload as unknown as HistoricalEvent);
      return;
    }
    if (eventType === "done") {
      handlers.onDone?.(payload as { cached?: boolean });
      return;
    }
    if (eventType === "error") {
      const message = typeof payload.message === "string" ? payload.message : "Request failed.";
      handlers.onError?.(message);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundaryIndex = buffer.indexOf("\n\n");
      while (boundaryIndex !== -1) {
        const message = buffer.slice(0, boundaryIndex);
        buffer = buffer.slice(boundaryIndex + 2);
        if (message.trim()) flushMessage(message);
        boundaryIndex = buffer.indexOf("\n\n");
      }
    }

    const tail = buffer.trim();
    if (tail) flushMessage(tail);
  } finally {
    reader.releaseLock();
  }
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
