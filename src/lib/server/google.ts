import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "./supabase";

/**
 * Google Calendar + Gmail, using plain REST calls (no heavy SDK).
 * Refresh tokens live in public.google_connections, which only the server can read.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.readonly",
];

export function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

// ---------- OAuth ----------

/** The app's public URL (Google needs the exact redirect URL you registered). */
export function appOrigin(req: Request) {
  return (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
}

const stateSecret = () => process.env.CRON_SECRET || process.env.GOOGLE_CLIENT_SECRET || "";

/** Signed, short-lived state so the callback knows which user is connecting. */
export function makeState(userId: string) {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: Date.now() + 10 * 60_000 })).toString("base64url");
  const sig = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readState(state: string): string | null {
  const [payload, sig] = state.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", stateSecret()).update(payload).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const { u, e } = JSON.parse(Buffer.from(payload, "base64url").toString());
  return typeof u === "string" && Date.now() < e ? u : null;
}

export function authUrl(origin: string, userId: string) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${origin}/api/google/callback`,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    include_granted_scopes: "true",
    state: makeState(userId),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCode(origin: string, code: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${origin}/api/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || json.error || "Google sign-in failed");
  let email: string | null = null;
  if (json.id_token) {
    try {
      email = JSON.parse(Buffer.from(json.id_token.split(".")[1], "base64url").toString()).email ?? null;
    } catch {
      /* not critical */
    }
  }
  return { refreshToken: json.refresh_token as string | undefined, scopes: json.scope as string, email };
}

// ---------- Client ----------

const tokenCache = new Map<string, { token: string; expires: number }>();

export class GoogleClient {
  constructor(
    private userId: string,
    private refreshToken: string,
    public email: string | null,
    private tz: string,
  ) {}

  /** Loads the user's connection, or null if they haven't connected Google. */
  static async forUser(userId: string, tz: string, db: SupabaseClient = adminClient()) {
    if (!googleConfigured()) return null;
    const { data } = await db.from("google_connections").select("refresh_token, email").eq("user_id", userId).maybeSingle();
    return data ? new GoogleClient(userId, data.refresh_token, data.email, tz) : null;
  }

  private async accessToken() {
    const cached = tokenCache.get(this.userId);
    if (cached && cached.expires > Date.now() + 60_000) return cached.token;
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        refresh_token: this.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      if (json.error === "invalid_grant") {
        throw new Error("Google access expired or was revoked. Reconnect Google in Me → Google.");
      }
      throw new Error(`Google token error: ${json.error_description || json.error}`);
    }
    tokenCache.set(this.userId, { token: json.access_token, expires: Date.now() + json.expires_in * 1000 });
    return json.access_token as string;
  }

  private async api(url: string, init: RequestInit = {}) {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json", ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const json = res.status === 204 ? {} : await res.json();
    if (!res.ok) throw new Error(`Google API ${res.status}: ${json.error?.message ?? "request failed"}`);
    return json;
  }

  // ----- Calendar -----

  async listEvents(timeMin: string, timeMax: string, max = 25) {
    const params = new URLSearchParams({
      timeMin: new Date(timeMin).toISOString(),
      timeMax: new Date(timeMax).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: String(max),
      timeZone: this.tz,
    });
    const json = await this.api(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
    return (json.items ?? []).map((e: GEvent) => ({
      id: e.id,
      title: e.summary ?? "(no title)",
      start: e.start?.dateTime ?? e.start?.date,
      end: e.end?.dateTime ?? e.end?.date,
      all_day: !e.start?.dateTime,
      location: e.location,
      link: e.hangoutLink,
    }));
  }

  async createEvent(ev: { title: string; start: string; end?: string; description?: string; location?: string }) {
    const start = new Date(ev.start);
    const end = ev.end ? new Date(ev.end) : new Date(start.getTime() + 60 * 60_000);
    const json = await this.api("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
      method: "POST",
      body: JSON.stringify({
        summary: ev.title,
        description: ev.description,
        location: ev.location,
        start: { dateTime: start.toISOString(), timeZone: this.tz },
        end: { dateTime: end.toISOString(), timeZone: this.tz },
      }),
    });
    return { id: json.id, title: json.summary, start: json.start?.dateTime, link: json.htmlLink };
  }

  async deleteEvent(id: string) {
    await this.api(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return { deleted: true };
  }

  // ----- Gmail (read-only) -----

  async searchEmails(query: string, max = 8) {
    const params = new URLSearchParams({ q: query || "in:inbox", maxResults: String(Math.min(max, 15)) });
    const list = await this.api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`);
    const ids: string[] = (list.messages ?? []).map((m: { id: string }) => m.id);
    return Promise.all(
      ids.map(async (id) => {
        const m = await this.api(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
        );
        const h = headerMap(m.payload?.headers);
        return {
          id,
          from: h.from,
          subject: h.subject,
          date: h.date,
          unread: (m.labelIds ?? []).includes("UNREAD"),
          snippet: decodeEntities(m.snippet ?? ""),
        };
      }),
    );
  }

  async readEmail(id: string) {
    const m = await this.api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
    const h = headerMap(m.payload?.headers);
    const body = extractText(m.payload).replace(/\n{3,}/g, "\n\n").trim();
    return { id, from: h.from, to: h.to, subject: h.subject, date: h.date, body: body.slice(0, 6000) };
  }
}

interface GEvent {
  id: string;
  summary?: string;
  location?: string;
  hangoutLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

interface GPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GPart[];
  headers?: { name: string; value: string }[];
}

function headerMap(headers: GPart["headers"] = []) {
  const out: Record<string, string> = {};
  for (const h of headers) out[h.name.toLowerCase()] = h.value;
  return out;
}

function findPart(part: GPart | undefined, mime: string): GPart | undefined {
  if (!part) return undefined;
  if (part.mimeType === mime && part.body?.data) return part;
  for (const child of part.parts ?? []) {
    const hit = findPart(child, mime);
    if (hit) return hit;
  }
  return undefined;
}

/** Prefers the plain-text body; falls back to HTML stripped of tags. */
function extractText(payload?: GPart): string {
  const plain = findPart(payload, "text/plain");
  if (plain) return Buffer.from(plain.body!.data!, "base64url").toString("utf8");
  const html = findPart(payload, "text/html");
  if (!html) return "";
  return decodeEntities(
    Buffer.from(html.body!.data!, "base64url")
      .toString("utf8")
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}
