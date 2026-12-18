import "server-only";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;

/** A client that acts as the signed-in user (Row Level Security applies). */
export function userClient(accessToken: string): SupabaseClient {
  return createClient(url(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Admin client for the reminder cron job. Bypasses RLS: never expose to the browser. */
export function adminClient(): SupabaseClient {
  return createClient(url(), process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Reads the bearer token from the request, checks it with Supabase, and enforces ALLOWED_EMAILS. */
export async function requireUser(req: Request): Promise<{ user: User; db: SupabaseClient }> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Not signed in");
  const db = userClient(token);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Session expired, please sign in again");

  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes((data.user.email ?? "").toLowerCase())) {
    throw new HttpError(403, "This Jarvis belongs to someone else");
  }
  return { user: data.user, db };
}

export function errorResponse(err: unknown): Response {
  const status = err instanceof HttpError ? err.status : 500;
  // Supabase errors are plain objects with a message, not Error instances.
  const message =
    err && typeof err === "object" && "message" in err && typeof err.message === "string"
      ? err.message
      : "Something went wrong";
  if (status === 500) console.error(err);
  return Response.json({ error: message }, { status });
}
