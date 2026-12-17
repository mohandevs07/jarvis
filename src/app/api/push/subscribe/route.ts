import { errorResponse, requireUser } from "@/lib/server/supabase";

/** Saves this device's push subscription. */
export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const { subscription } = (await req.json()) as {
      subscription?: { endpoint: string; keys?: { p256dh?: string; auth?: string } };
    };
    if (!subscription?.endpoint || !subscription.keys?.p256dh || !subscription.keys.auth) {
      return Response.json({ error: "Invalid subscription" }, { status: 400 });
    }
    const { error } = await db.from("push_subscriptions").upsert(
      {
        user_id: user.id,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        user_agent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      },
      { onConflict: "endpoint" },
    );
    if (error) throw error;
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Removes this device's push subscription. */
export async function DELETE(req: Request) {
  try {
    const { db } = await requireUser(req);
    const { endpoint } = (await req.json()) as { endpoint?: string };
    if (endpoint) await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
