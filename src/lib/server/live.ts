import "server-only";
import { GoogleGenAI } from "@google/genai";

/* Live information for Jarvis: web search (Groq Compound, or Gemini grounding) and weather (Open-Meteo). Free. */

const SEARCH_TIMEOUT_MS = 20_000;
let client: GoogleGenAI | null = null;

function geminiModels() {
  const list = (process.env.AI_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("gemini:"))
    .map((s) => s.slice("gemini:".length));
  return list.length ? list : ["gemini-3.5-flash-lite"];
}

/**
 * Searches the web and returns a short factual answer with its sources.
 * 1) Groq Compound (built-in web search, free tier) 2) Gemini + Google Search grounding
 * (works only if that Gemini project's quota includes search).
 */
export async function webSearch(query: string, tz: string) {
  const now = new Date().toLocaleString("en-IN", { timeZone: tz, dateStyle: "full", timeStyle: "short" });
  const instructions = `Search the web to answer. Current time: ${now} (${tz}). Be factual and concise (max ~150 words). Include key numbers, dates and names. If results disagree or are unclear, say so.`;
  const errors: string[] = [];
  if (process.env.GROQ_API_KEY) {
    for (const model of ["groq/compound-mini", "groq/compound"]) {
      try {
        return await groqSearch(model, query, instructions);
      } catch (err) {
        errors.push(`${model}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  if (process.env.GEMINI_API_KEY) {
    try {
      return await geminiSearch(query, instructions);
    } catch (err) {
      errors.push(`gemini: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (!errors.length) throw new Error("Web search needs GROQ_API_KEY (free at console.groq.com).");
  console.warn("[jarvis] web search failed", errors);
  throw new Error("Web search is unavailable right now (free limits reached or no search key). Try again later.");
}

interface GroqSearchResult {
  title?: string;
  url?: string;
}

async function groqSearch(model: string, query: string, instructions: string) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: query },
      ],
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
  const msg = json.choices?.[0]?.message ?? {};
  const results: GroqSearchResult[] = (msg.executed_tools ?? []).flatMap(
    (t: { search_results?: { results?: GroqSearchResult[] } }) => t.search_results?.results ?? [],
  );
  const sources = results
    .filter((r) => r.url)
    .slice(0, 5)
    .map((r) => ({ title: r.title ?? "source", url: r.url }));
  return { answer: String(msg.content ?? ""), sources, searched: true };
}

async function geminiSearch(query: string, instructions: string) {
  client ??= new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
    httpOptions: { timeout: SEARCH_TIMEOUT_MS, retryOptions: { attempts: 1 } },
  });
  let lastErr: unknown;
  // Cheapest/fastest models first for search: try the list from the end (lite models are last).
  for (const model of [...geminiModels()].reverse()) {
    try {
      const res = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: query }] }],
        config: {
          tools: [{ googleSearch: {} }],
          systemInstruction: instructions,
        },
      });
      const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = chunks
        .map((c) => c.web)
        .filter((w): w is { uri?: string; title?: string } => !!w?.uri)
        .slice(0, 5)
        .map((w) => ({ title: w.title ?? "source", url: w.uri }));
      return { answer: res.text ?? "", sources, searched: sources.length > 0 };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Gemini search failed");
}

const WEATHER_CODES: Record<number, string> = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
  66: "freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "light showers", 81: "showers", 82: "heavy showers", 85: "snow showers", 86: "snow showers",
  95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with hail",
};

/** Current weather and a short daily forecast for a place name. */
export async function weather(place: string, days = 3) {
  const geo = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(place)}`,
    { signal: AbortSignal.timeout(8000) },
  ).then((r) => r.json());
  const loc = geo.results?.[0];
  if (!loc) throw new Error(`I couldn't find a place called "${place}".`);
  const params = new URLSearchParams({
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    timezone: "auto",
    forecast_days: String(Math.min(Math.max(days, 1), 7)),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
  });
  const w = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(8000) }).then((r) =>
    r.json(),
  );
  if (!w.current) throw new Error("Weather service didn't answer. Try again in a minute.");
  return {
    place: [loc.name, loc.admin1, loc.country].filter(Boolean).join(", "),
    now: {
      temp_c: w.current.temperature_2m,
      feels_like_c: w.current.apparent_temperature,
      humidity: w.current.relative_humidity_2m,
      wind_kmh: w.current.wind_speed_10m,
      sky: WEATHER_CODES[w.current.weather_code] ?? "unknown",
    },
    days: (w.daily?.time ?? []).map((date: string, i: number) => ({
      date,
      sky: WEATHER_CODES[w.daily.weather_code[i]] ?? "unknown",
      min_c: w.daily.temperature_2m_min[i],
      max_c: w.daily.temperature_2m_max[i],
      rain_chance: w.daily.precipitation_probability_max[i],
      sunrise: w.daily.sunrise[i]?.slice(11),
      sunset: w.daily.sunset[i]?.slice(11),
    })),
  };
}
