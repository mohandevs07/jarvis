import { googleConfigured } from "@/lib/server/google";
import { adminClient, errorResponse, requireUser } from "@/lib/server/supabase";

/** Is Google set up on the server, and has this user connected it? */
export async function POST(req: Request) {
  try {
    const { user } = await requireUser(req);
    if (!googleConfigured()) return Response.json({ configured: false, connected: false });
    const { data } = await adminClient()
      .from("google_connections")
      .select("email, scopes")
      .eq("user_id", user.id)
      .maybeSingle();
    return Response.json({ configured: true, connected: !!data, email: data?.email ?? null });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Disconnect: revoke the token at Google and forget it. */
export async function DELETE(req: Request) {
  try {
    const { user } = await requireUser(req);
    const db = adminClient();
    const { data } = await db.from("google_connections").select("refresh_token").eq("user_id", user.id).maybeSingle();
    if (data) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(data.refresh_token)}`, {
        method: "POST",
      }).catch(() => {});
      await db.from("google_connections").delete().eq("user_id", user.id);
    }
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
