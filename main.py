from typing import Optional, List, Literal, Dict, Union
from pydantic import BaseModel, Field
from dotenv import load_dotenv
import os
from google import genai
from fastapi import FastAPI, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.encoders import jsonable_encoder
from pathlib import Path
from datetime import date, datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import quote, quote_plus
from urllib.request import Request, urlopen
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from threading import Lock

load_dotenv()

FRONTEND_DIR = Path(__file__).parent / "frontend" / "dist"

email = os.getenv("WIKIDATA_EMAIL")
agent = os.getenv("WIKIDATA_AGENT")
url = os.getenv("WIKIDATA_URL")
gemini_key = os.getenv("GEMINI_API_KEY")
supabase_url = (os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL") or "").rstrip("/")
supabase_service_role_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

client = genai.Client(api_key=gemini_key)

pair_locks: Dict[str, Lock] = {}
pair_locks_guard = Lock()

def normalize_key(name: str) -> str:
    return name.strip().lower().replace(" ", "_")

def pair_cache_key(a: str, b: str) -> str:
    return "__".join(sorted([normalize_key(a), normalize_key(b)]))

def get_pair_lock(cache_key: str) -> Lock:
    with pair_locks_guard:
        if cache_key not in pair_locks:
            pair_locks[cache_key] = Lock()
        return pair_locks[cache_key]

def build_timeline_cache_record(
    country_1: str,
    country_2: str,
    events: List[Dict],
    *,
    is_example: bool = False,
    label: Optional[str] = None,
    source_model: Optional[str] = "gemini-3.1-flash-lite",
) -> Dict:
    now = datetime.now(timezone.utc)
    return {
        "cache_key": pair_cache_key(country_1, country_2),
        "country_1": country_1,
        "country_2": country_2,
        "label": label,
        "events": jsonable_encoder(events),
        "is_example": is_example,
        "source_model": source_model,
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
        "expires_at": None if is_example else (now + timedelta(days=1)).isoformat(),
    }

def require_supabase_config():
    if not supabase_url or not supabase_service_role_key:
        raise HTTPException(
            status_code=500,
            detail="Supabase server configuration is missing.",
        )

def supabase_request(
    method: str,
    path: str,
    payload: Optional[Union[Dict, List]] = None,
    extra_headers: Optional[Dict[str, str]] = None,
):
    require_supabase_config()
    body = None if payload is None else json.dumps(jsonable_encoder(payload)).encode("utf-8")
    headers = {
        "apikey": supabase_service_role_key,
        "Authorization": f"Bearer {supabase_service_role_key}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)

    request = Request(
        f"{supabase_url}{path}",
        data=body,
        method=method,
        headers=headers,
    )

    try:
        with urlopen(request, timeout=20) as response:
            response_body = response.read().decode("utf-8")
    except HTTPError as err:
        try:
            detail = err.read().decode("utf-8")
        except Exception:
            detail = err.reason
        raise HTTPException(
            status_code=502,
            detail=f"Supabase request failed ({err.code}): {detail}",
        )
    except URLError as err:
        raise HTTPException(
            status_code=502,
            detail=f"Supabase is unreachable: {err.reason}",
        )

    if not response_body:
        return None
    return json.loads(response_body)

def get_timeline_cache_record(cache_key: str) -> Optional[Dict]:
    escaped_key = quote(cache_key, safe="")
    rows = supabase_request(
        "GET",
        f"/rest/v1/timeline_cache?cache_key=eq.{escaped_key}&select=*",
    )
    if not rows:
        return None

    record = rows[0]
    expires_at = record.get("expires_at")
    if record.get("is_example") or not expires_at:
        return record

    expires_at_datetime = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
    if expires_at_datetime > datetime.now(timezone.utc):
        return record

    return None

def save_timeline_cache_record(record: Dict) -> Dict:
    rows = supabase_request(
        "POST",
        "/rest/v1/timeline_cache?on_conflict=cache_key&select=*",
        [record],
        {"Prefer": "resolution=merge-duplicates,return=representation"},
    )
    if not rows:
        raise HTTPException(
            status_code=502,
            detail="Supabase did not return the saved timeline.",
        )
    return rows[0]

def timeline_response_from_cache_record(record: Dict) -> Dict:
    return {"events": record.get("events") or []}

def save_analytics_event(
    event_name: str,
    *,
    session_id: Optional[str] = None,
    path: Optional[str] = None,
    pair_cache_key: Optional[str] = None,
    metadata: Optional[Dict] = None,
):
    try:
        supabase_request(
            "POST",
            "/rest/v1/analytics_events",
            [{
                "event_name": event_name,
                "session_id": session_id,
                "path": path,
                "pair_cache_key": pair_cache_key,
                "metadata": metadata or {},
            }],
            {"Prefer": "return=minimal"},
        )
    except Exception as err:
        print(f"Analytics event failed: {event_name}: {err}")

def invalid_pair_message(country_1: str, country_2: str) -> str:
    return f"{country_1} and {country_2} must both be historical entities or topics."

def is_error_result(result: object) -> bool:
    return isinstance(result, dict) and "error" in result

def is_saveable_timeline_result(result: object) -> bool:
    return (
        isinstance(result, dict)
        and "error" not in result
        and isinstance(result.get("events"), list)
        and len(result["events"]) > 0
    )

def gemini_status_code(err: Exception) -> Optional[int]:
    status_code = getattr(err, "status_code", None)
    if isinstance(status_code, int):
        return status_code

    response = getattr(err, "response", None)
    response_status_code = getattr(response, "status_code", None)
    if isinstance(response_status_code, int):
        return response_status_code

    return None

def gemini_error_message(err: Exception) -> Optional[str]:
    status_code = gemini_status_code(err)
    message = str(err).lower()

    if (
        status_code == 429
        or "429" in message
        or "resource_exhausted" in message
        or "rate limit" in message
        or "quota" in message
    ):
        return "Please try again later."

    if (
        status_code == 503
        or "503" in message
        or "service unavailable" in message
        or "overloaded" in message
    ):
        return "Please try again later."

    return None

def build_countries_string(country):
    country = country.rstrip(" ")
    country = country.lower()
    country = country.replace(" ", "_")
    return country

def validate_entry(entity: str):
    validation_prompt = f"""
            You are a strict filter for a historical timeline system.

            Decide if the input represents a geopolitical or historical entity suitable for a world history timeline.

            Valid examples:
            - Roman Empire
            - United States
            - Ming Dynasty
            - Ottoman Empire
            - Ancient Egypt
            - British Empire
            - India
            - USA
            - France

            Invalid examples:
            - Bob
            - Apple
            - John
            - Minecraft
            - Dog
            - Random objects or people

            Return ONLY:
            YES or NO

            Input: {entity}
            """
    try:
        validation_response = client.models.generate_content(
            model="gemini-3.1-flash-lite",
            contents=validation_prompt,
            config={
                "response_mime_type": "application/json",
                "response_json_schema": ValidationResponse.model_json_schema(),
            },
        )
    except Exception as err:
        message = gemini_error_message(err)
        if message:
            return {"error": message}
        raise
    is_historical = ValidationResponse.model_validate_json(validation_response.text).is_historical
    if is_historical == "NO":
        raise HTTPException(
            status_code=400,
            detail=f"{entity} is not a country, empire, civilization, or region.",
        )
    return build_countries_string(entity)

def generate_events_for_country(country):
    altered_country = build_countries_string(country)

    prompt = f"""
        You are a historical data extraction system. Your job is to convert Wikipedia articles into structured timeline events.

        You will receive the user's input and a Wikipedia article link for that input.

        First decide whether the user's input is a historical entity or historical topic suitable for a world history timeline.
        Valid inputs include countries, empires, civilizations, dynasties, kingdoms, states, historical regions, important historical people, wars, revolutions, battles, movements, and historical periods.
        Invalid inputs include companies, games, animals, objects, foods, fictional topics, or vague/common names that are not themselves historical entities or historical topics.

        If it is not suitable, return:
        - is_historical: "NO"
        - events: []

        Only if it is suitable, return:
        - is_historical: "YES"
        - events: the extracted timeline events

        Extract the most important historical events mentioned in the article that would help someone compare this civilization's history against another civilization on a timeline.

        Rules:
        - Only extract events explicitly supported by the provided article.
        - Do not invent dates, people, places, or events.
        - If an event does not have a clear year/date, do not include it.
        - Convert BCE dates into negative years:
            - 500 BCE → -500
            - 44 BCE → -44
            - 100 CE → 100
        - Focus on major historical events:
            - founding or collapse of states
            - major wars and battles
            - changes in rulers or governments
            - important treaties
            - major cultural/scientific developments
            - major economic or social changes
        - Avoid including every minor event. Select events that would be meaningful on a world history timeline.
        - Pick at least 25 events if possible. Make sure to include modern events as well as ancient history.
        - If an event spans multiple years, include both the start year and end year.
        - Keep descriptions concise and understandable.

        User input:
        {country}

        Here is the Wikipedia article link to use only if the user input is suitable:
        https://en.wikipedia.org/wiki/{altered_country}
        """
    try:
        response = client.models.generate_content(
            model="gemini-3.1-flash-lite",
            contents=prompt,
            config={
                "response_mime_type": "application/json",
                "response_json_schema": Events.model_json_schema(),
            },
        )
    except Exception as err:
        message = gemini_error_message(err)
        if message:
            return {"error": message}
        raise
    events = Events.model_validate_json(response.text)
    if events.is_historical == "NO":
        return {"error": f"{country} is not a historical entity or topic."}
    return [
        {
            **e.model_dump(),
            "country": country,
        }
        for e in events.events
    ]


def generate_timeline_for_pair(country_1, country_2):
    total_events = []

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = {
            executor.submit(generate_events_for_country, country_1): country_1,
            executor.submit(generate_events_for_country, country_2): country_2,
        }
        for future in as_completed(futures):
            events = future.result()
            if is_error_result(events):
                return events
            total_events.extend(events)

    if not total_events:
        return {"error": invalid_pair_message(country_1, country_2)}

    return {"events": total_events}


def sse_message(event_type: str, payload: Dict) -> str:
    encoded_payload = jsonable_encoder(payload)
    return f"event: {event_type}\ndata: {json.dumps(encoded_payload)}\n\n"


def stream_timeline_for_pair(
    country_1: str,
    country_2: str,
    session_id: Optional[str] = None,
):
    key = pair_cache_key(country_1, country_2)
    try:
        save_analytics_event(
            "timeline_requested",
            session_id=session_id,
            path="/generate_timeline_stream",
            pair_cache_key=key,
        )
        lock = get_pair_lock(key)
        with lock:
            cached = get_timeline_cache_record(key)
            if cached:
                save_analytics_event(
                    "timeline_cache_hit",
                    session_id=session_id,
                    path="/generate_timeline_stream",
                    pair_cache_key=key,
                )
                yield sse_message("status", {"phase": "cached"})
                for event in cached.get("events") or []:
                    yield sse_message("event", event)
                yield sse_message("done", {"cached": True})
                return

            yield sse_message("status", {"phase": "generating"})

            total_events = []
            with ThreadPoolExecutor(max_workers=2) as executor:
                futures = {
                    executor.submit(generate_events_for_country, country_1): country_1,
                    executor.submit(generate_events_for_country, country_2): country_2,
                }
                for future in as_completed(futures):
                    events = future.result()
                    if is_error_result(events):
                        save_analytics_event(
                            "timeline_generation_failed",
                            session_id=session_id,
                            path="/generate_timeline_stream",
                            pair_cache_key=key,
                            metadata={"message": events["error"]},
                        )
                        yield sse_message("error", {"message": events["error"]})
                        return
                    total_events.extend(events)
                    for event in events:
                        yield sse_message("event", event)

            if not total_events:
                message = invalid_pair_message(country_1, country_2)
                save_analytics_event(
                    "timeline_generation_failed",
                    session_id=session_id,
                    path="/generate_timeline_stream",
                    pair_cache_key=key,
                    metadata={"message": message},
                )
                yield sse_message(
                    "error",
                    {"message": message},
                )
                return

            cache_record = build_timeline_cache_record(country_1, country_2, total_events)
            save_timeline_cache_record(cache_record)
            save_analytics_event(
                "timeline_generated",
                session_id=session_id,
                path="/generate_timeline_stream",
                pair_cache_key=key,
                metadata={"event_count": len(total_events)},
            )
            yield sse_message("done", {"cached": False})
    except HTTPException as err:
        save_analytics_event(
            "timeline_generation_failed",
            session_id=session_id,
            path="/generate_timeline_stream",
            pair_cache_key=key,
            metadata={"message": err.detail if isinstance(err.detail, str) else "Request failed."},
        )
        yield sse_message(
            "error",
            {"message": err.detail if isinstance(err.detail, str) else "Request failed."},
        )
    except Exception as err:
        message = gemini_error_message(err) or "Request failed."
        save_analytics_event(
            "timeline_generation_failed",
            session_id=session_id,
            path="/generate_timeline_stream",
            pair_cache_key=key,
            metadata={"message": message},
        )
        yield sse_message("error", {"message": message})

class HistoricalEvent(BaseModel):
    name: str = Field(description="Name of historical event")
    year: int = Field(description="Year the event occurred. Use negative for BCE and positive integers for AD")
    end_year: Optional[int] = None
    country: str
    category: Literal["war", "politics", "economy", "culture", "technology", "religion", "society", "other"]
    description: str = Field(description="Provide a brief description that explains what the event is")
    location: Optional[str] = None
    importance: Literal["little", "medium", "major"]
    event_date: Optional[date] = None
    expandable: bool = Field(description="Indicates whether the event can be expanded to show more details or sub-events. If the event has a wikipedia page or is a major historical event, set this to true. Otherwise, set it to false.")

class Events(BaseModel):
    is_historical: Literal["YES", "NO"]
    events: List[HistoricalEvent]

class BlowupEvent(BaseModel):
    name: str = Field(description="Name of historical event")
    year: int = Field(description="Year the event occurred. Use negative for BCE and positive integers for AD")
    end_year: Optional[int] = None
    country: str
    category: Literal["war", "politics", "economy", "culture", "technology", "religion", "society", "other"]
    description: str = Field(description="Provide a brief description that explains what the event is")
    location: Optional[str] = None
    importance: Literal["little", "medium", "major"]
    event_date: Optional[date] = None
    main_event: HistoricalEvent = Field(description="The main event that this blowup event is associated with")
    expandable: bool = Field(description="Indicates whether the event can be expanded to show more details or sub-events")

class BlowupEvents(BaseModel):
    events: List[BlowupEvent]

class ValidationResponse(BaseModel):
    is_historical: Literal["YES", "NO"]

class AnalyticsEventRequest(BaseModel):
    event_name: Literal["site_visit"]
    session_id: Optional[str] = None
    path: Optional[str] = None
    metadata: Optional[Dict] = None

origins = ["http://localhost:5173",
           "https://history-timeline-dv7.pages.dev",]

EXAMPLES = [
    {"a": "Roman Empire", "b": "Han Dynasty", "label": "Roman Empire vs Han Dynasty"},
    {"a": "Ottoman Empire", "b": "Ming Dynasty", "label": "Ottoman vs Ming"},
    {"a": "Ancient Egypt", "b": "Mesopotamia", "label": "Egypt vs Mesopotamia"},
]

app = FastAPI()

geocode_cache: Dict[str, Optional[Dict[str, Union[str, float]]]] = {}

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/geocode")
def geocode(query: str):
    cleaned_query = query.strip()
    if not cleaned_query:
        raise HTTPException(status_code=400, detail="Query is required")

    cache_key = cleaned_query.lower()
    if cache_key in geocode_cache:
        cached = geocode_cache[cache_key]
        if cached is None:
            raise HTTPException(status_code=404, detail="No location found")
        return cached

    url = (
        "https://nominatim.openstreetmap.org/search"
        f"?q={quote_plus(cleaned_query)}&format=jsonv2&limit=1"
    )
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            # Nominatim asks for a clear identifying user agent.
            "User-Agent": "history-timeline-app/1.0",
        },
    )

    try:
        with urlopen(request, timeout=10) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except Exception:
        geocode_cache[cache_key] = None
        raise HTTPException(status_code=502, detail="Location lookup failed")

    first = payload[0] if payload else None
    if not first:
        geocode_cache[cache_key] = None
        raise HTTPException(status_code=404, detail="No location found")

    result = {
        "lat": float(first["lat"]),
        "lon": float(first["lon"]),
        "label": first.get("display_name", cleaned_query),
    }
    geocode_cache[cache_key] = result
    return result

@app.get("/")
def read_root():
    return {"message": "Welcome to the Historical Timeline API"}

@app.post("/analytics/event")
def analytics_event(event: AnalyticsEventRequest):
    save_analytics_event(
        event.event_name,
        session_id=event.session_id,
        path=event.path,
        metadata=event.metadata,
    )
    return {"ok": True}

@app.post("/generate_timeline")
def generate_timeline(
    country_1 = Form(...),
    country_2 = Form(...),
    session_id: Optional[str] = Form(None),
):
    key = pair_cache_key(country_1, country_2)
    save_analytics_event(
        "timeline_requested",
        session_id=session_id,
        path="/generate_timeline",
        pair_cache_key=key,
    )
    lock = get_pair_lock(key)
    with lock:
        cached = get_timeline_cache_record(key)
        if cached:
            save_analytics_event(
                "timeline_cache_hit",
                session_id=session_id,
                path="/generate_timeline",
                pair_cache_key=key,
            )
            return timeline_response_from_cache_record(cached)

        result = generate_timeline_for_pair(country_1, country_2)
        if is_error_result(result):
            save_analytics_event(
                "timeline_generation_failed",
                session_id=session_id,
                path="/generate_timeline",
                pair_cache_key=key,
                metadata={"message": result["error"]},
            )
            return result

        if not is_saveable_timeline_result(result):
            message = invalid_pair_message(country_1, country_2)
            save_analytics_event(
                "timeline_generation_failed",
                session_id=session_id,
                path="/generate_timeline",
                pair_cache_key=key,
                metadata={"message": message},
            )
            return {"error": message}

        cache_record = build_timeline_cache_record(country_1, country_2, result["events"])
        saved = save_timeline_cache_record(cache_record)
        save_analytics_event(
            "timeline_generated",
            session_id=session_id,
            path="/generate_timeline",
            pair_cache_key=key,
            metadata={"event_count": len(saved.get("events") or [])},
        )
        return timeline_response_from_cache_record(saved)

@app.post("/generate_timeline_stream")
def generate_timeline_stream(
    country_1 = Form(...),
    country_2 = Form(...),
    session_id: Optional[str] = Form(None),
):
    return StreamingResponse(
        stream_timeline_for_pair(country_1, country_2, session_id=session_id),
        media_type="text/event-stream",
    )

@app.post("/blowup_event")
def blowup_event(event = Form(...)):
    validation_prompt = f"""
        You are a strict filter for a historical timeline system.

        Determine whether the input is a historical topic suitable for generating a timeline.

        Valid examples:
        - Roman Empire
        - American Revolutionary War
        - French Revolution
        - Ottoman Empire
        - Ming Dynasty
        - Battle of Hastings
        - Cold War
        - World War II
        - Fall of Constantinople

        Invalid examples:
        - Bob
        - Apple
        - Minecraft
        - Dog
        - Pizza
        - Taylor Swift

        Return only a JSON object indicating whether it is historical.

        Return ONLY:
        YES or NO

        Input: {event}
        """
    try:
        validation_response = client.models.generate_content(
            model="gemini-3.1-flash-lite",
            contents=validation_prompt,
            config={
                "response_mime_type": "application/json",
                "response_json_schema": ValidationResponse.model_json_schema(),
            },
        )
    except Exception as err:
        message = gemini_error_message(err)
        if message:
            return {"error": message}
        raise
    is_historical = ValidationResponse.model_validate_json(validation_response.text).is_historical
    if is_historical == "NO":
        return {"error": f"{event} is not a country, empire, civilization, or region."}
    clean_event = build_countries_string(event)
    url = f"https://en.wikipedia.org/wiki/{clean_event}"
    prompt = f"""
        You are a historical data extraction system. Your job is creating a detailed timeline for a single historical event.

        You will receive the link of a Wikipedia article about a historical topic, conflict, revolution, or historical period.

        Return the events sorted from earliest to latest.

        Rules:
        - Extract information that is related to the main historical event. If it is not related to the main country or event, do not include it.
        - Only extract events explicitly supported by the provided article.
        - Do not invent dates, people, places, or events.
        - If an event does not have a clear year/date, do not include it.
        - Convert BCE dates into negative years:
            - 500 BCE → -500
            - 44 BCE → -44
            - 100 CE → 100
        Focus on the key milestones within this historical event, such as:
            - declarations or beginnings
            - major battles or campaigns
            - important political decisions
            - treaties or peace agreements
            - turning points
            - significant leadership changes
            - the conclusion of the event
            - major consequences that occurred immediately afterward
        - Avoid including every minor event. Select events that would be meaningful on a world history timeline.
        - Pick at least 10 of the most important events if possible.
        - Keep descriptions concise and understandable.
        - Set "expandable" to true if the sub-event is itself a significant historical topic, battle, or campaign that has its own detailed history (e.g. a major battle within a war), otherwise set it to false. If the event is a war, set "expandable" to true for the main war event.

        Here is link of the wikipedia article to use
        {url}"""
    
    try:
        response = client.models.generate_content(
            model="gemini-3.1-flash-lite",
            contents=prompt,
            config={
                "response_mime_type": "application/json",
                "response_json_schema": BlowupEvents.model_json_schema(),
            },
        )
    except Exception as err:
        message = gemini_error_message(err)
        if message:
            return {"error": message}
        raise
    try:
        events = BlowupEvents.model_validate_json(response.text)
        return {"events": events.events}
    except Exception as e:
        print(f"Error occurred: {e}")
        return {"error": "Unable to generate event timeline. Please try again."}

if FRONTEND_DIR.exists():
    assets_dir = FRONTEND_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/")
    def read_root():
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/favicon.svg")
    def favicon():
        favicon_path = FRONTEND_DIR / "favicon.svg"
        if favicon_path.exists():
            return FileResponse(favicon_path)
        return FileResponse(FRONTEND_DIR / "index.html")
