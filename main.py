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
from datetime import date
from contextlib import asynccontextmanager
from urllib.parse import quote_plus
from urllib.request import Request, urlopen
import json
from concurrent.futures import ThreadPoolExecutor, as_completed

load_dotenv()

FRONTEND_DIR = Path(__file__).parent / "frontend" / "dist"

email = os.getenv("WIKIDATA_EMAIL")
agent = os.getenv("WIKIDATA_AGENT")
url = os.getenv("WIKIDATA_URL")
gemini_key = os.getenv("GEMINI_API_KEY")

client = genai.Client(api_key=gemini_key)

timeline_cache: Dict[str, Dict] = {}

def preload_example():
    for example in EXAMPLES:
        key = pair_cache_key(example["a"], example["b"])
        if key not in timeline_cache:
            try:
                result = generate_timeline_for_pair(example["a"], example["b"])
                if "events" in result:
                    timeline_cache[key] = result
            except Exception as e:
                print(f"Failed to preload example: {example['label']}: {e}")

def normalize_key(name: str) -> str:
    return name.strip().lower().replace(" ", "_")

def pair_cache_key(a: str, b: str) -> str:
    return "__".join(sorted([normalize_key(a), normalize_key(b)]))

def is_gemini_503_error(err: Exception) -> bool:
    status_code = getattr(err, "status_code", None)
    if status_code == 503:
        return True

    response = getattr(err, "response", None)
    if response is not None and getattr(response, "status_code", None) == 503:
        return True

    message = str(err).lower()
    return "503" in message or "service unavailable" in message or "overloaded" in message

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
        if is_gemini_503_error(err):
            return {"error": "The servers are busy. Please try again later."}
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

        You will receive the link of a Wikipedia article about a historical civilization, country, empire, person, or historical topic.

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

        Here is link of the wikipedia article to use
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
        if is_gemini_503_error(err):
            return {"error": "The servers are busy. Please try again later."}
        raise
    events = Events.model_validate_json(response.text)
    return [
        {
            **e.model_dump(),
            "country": country,
        }
        for e in events.events
    ]


def generate_timeline_for_pair(country_1, country_2):
    total_events = []
    for country in [country_1, country_2]:
        validated = validate_entry(country)
        if isinstance(validated, dict) and "error" in validated:
            return validated

    with ThreadPoolExecutor(max_workers=2) as executor:
        futures = {
            executor.submit(generate_events_for_country, country_1): country_1,
            executor.submit(generate_events_for_country, country_2): country_2,
        }
        for future in as_completed(futures):
            events = future.result()
            if isinstance(events, dict) and "error" in events:
                return events
            total_events.extend(events)

    return {"events": total_events}


def sse_message(event_type: str, payload: Dict) -> str:
    encoded_payload = jsonable_encoder(payload)
    return f"event: {event_type}\ndata: {json.dumps(encoded_payload)}\n\n"


def stream_timeline_for_pair(country_1: str, country_2: str):
    key = pair_cache_key(country_1, country_2)
    try:
        cached = timeline_cache.get(key)
        if cached and "events" in cached:
            yield sse_message("status", {"phase": "cached"})
            for event in cached["events"]:
                yield sse_message("event", event)
            yield sse_message("done", {"cached": True})
            return

        yield sse_message("status", {"phase": "validating"})
        for country in [country_1, country_2]:
            validate_entry(country)

        yield sse_message("status", {"phase": "generating"})

        total_events = []
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = {
                executor.submit(generate_events_for_country, country_1): country_1,
                executor.submit(generate_events_for_country, country_2): country_2,
            }
            for future in as_completed(futures):
                events = future.result()
                total_events.extend(events)
                for event in events:
                    yield sse_message("event", event)

        timeline_cache[key] = {"events": total_events}
        yield sse_message("done", {"cached": False})
    except HTTPException as err:
        yield sse_message(
            "error",
            {"message": err.detail if isinstance(err.detail, str) else "Request failed."},
        )
    except Exception as err:
        yield sse_message("error", {"message": str(err) or "Request failed."})

@asynccontextmanager
async def lifespan(app: FastAPI):
    preload_example()
    yield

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

origins = ["http://localhost:5173",
           "https://history-timeline-dv7.pages.dev",]

EXAMPLES = [
    {"a": "Roman Empire", "b": "Han Dynasty", "label": "Roman Empire vs Han Dynasty"},
    {"a": "Ottoman Empire", "b": "Ming Dynasty", "label": "Ottoman vs Ming"},
    {"a": "Ancient Egypt", "b": "Mesopotamia", "label": "Egypt vs Mesopotamia"},
]

app = FastAPI(lifespan=lifespan)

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

@app.post("/generate_timeline")
def generate_timeline(country_1 = Form(...), country_2 = Form(...)):
    key = pair_cache_key(country_1, country_2)
    if key in timeline_cache:
        return timeline_cache[key]
    
    result = generate_timeline_for_pair(country_1, country_2)
    if "events" in result:
        timeline_cache[key] = result
    return result

@app.post("/generate_timeline_stream")
def generate_timeline_stream(country_1 = Form(...), country_2 = Form(...)):
    return StreamingResponse(
        stream_timeline_for_pair(country_1, country_2),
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
        if is_gemini_503_error(err):
            return {"error": "The servers are busy. Please try again later."}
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
        if is_gemini_503_error(err):
            return {"error": "The servers are busy. Please try again later."}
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
