import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { adminClient, HttpError, userClient } from "@/lib/server/supabase";
import { createClient } from "@supabase/supabase-js";

/**
 * Lets a paired laptop act as its owner for one request, with Row Level Security still on.
 * The helper's device token is checked against the devices table; then a short-lived session
 * is created for the owner (a magic link that is verified on the server and never emailed).
 * Call `end()` afterwards to sign that session out.
 */
export async function deviceUser(req: Request): Promise<{ user: User; db: SupabaseClient; deviceId: string; end: () => Promise<void> }> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || token.length < 20) throw new HttpError(401, "Missing device token");
  const admin = adminClient();
  const token_hash = createHash("sha256").update(token).digest("hex");
  const { data: device } = await admin.from("devices").select("id, user_id").eq("token_hash", token_hash).maybeSingle();
  if (!device) throw new HttpError(401, "unknown device");

  const { data: owner, error: ownerErr } = await admin.auth.admin.getUserById(device.user_id);
  if (ownerErr || !owner.user?.email) throw new HttpError(401, "Device owner not found");
  const email = owner.user.email;
  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(email.toLowerCase())) throw new HttpError(403, "This Jarvis belongs to someone else");

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !link.properties?.hashed_token) throw new HttpError(500, `Couldn't start a session: ${linkErr?.message ?? "no token"}`);
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: verified, error: verifyErr } = await anon.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  const session = verified.session;
  if (verifyErr || !session || !verified.user) throw new HttpError(500, `Couldn't start a session: ${verifyErr?.message ?? "no session"}`);

  await admin.from("devices").update({ last_seen: new Date().toISOString() }).eq("id", device.id);
  return {
    user: verified.user,
    db: userClient(session.access_token),
    deviceId: device.id,
    end: async () => {
      await admin.auth.admin.signOut(session.access_token, "local").catch(() => {});
    },
  };
}
