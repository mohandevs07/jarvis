import { timingSafeEqual } from "node:crypto";
import { sendDueBriefings } from "@/lib/server/briefing";
import { sendNudges } from "@/lib/server/nudges";
import { pushToUser } from "@/lib/server/push";
import { adminClient, errorResponse } from "@/lib/server/supabase";

export const maxDuration = 60;

/**
 * Called every minute by Supabase pg_cron (see supabase/cron.sql).
 * Sends every reminder that is due and not yet sent, any morning briefings that are due, and proactive nudges.
 */
export async function POST(req: Request) {
  try {
    if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const db = adminClient();
    const { data: due, error } = await db
      .from("reminders")
      .select("id, user_id, title, body, task_id")
      .is("sent_at", null)
      .lte("remind_at", new Date().toISOString())
      .order("remind_at")
      .limit(100);
    if (error) throw error;
    const briefings = await sendDueBriefings(db).catch((err) => {
      console.error("[jarvis] briefings failed", err);
      return 0;
    });
    const nudges = await sendNudges(db).catch((err) => {
      console.error("[jarvis] nudges failed", err);
      return 0;
    });
    if (!due?.length) return Response.json({ sent: 0, briefings, nudges });

    // Claim the reminders first so an overlapping run can't send them twice.
    const { data: claimed, error: claimError } = await db
      .from("reminders")
      .update({ sent_at: new Date().toISOString() })
      .in("id", due.map((r) => r.id))
      .is("sent_at", null)
      .select("id");
    if (claimError) throw claimError;
    const claimedIds = new Set((claimed ?? []).map((r) => r.id));

    let sent = 0;
    for (const r of due.filter((r) => claimedIds.has(r.id))) {
      try {
        const res = await pushToUser(db, r.user_id, {
          title: `⏰ ${r.title}`,
          body: r.body ?? "Tap to open Jarvis",
          url: r.task_id ? "/?tab=tasks" : "/",
          tag: `reminder-${r.id}`,
        });
        sent += res.sent;
      } catch (err) {
        console.error("[jarvis] reminder push failed", r.id, err);
      }
    }
    return Response.json({ due: due.length, sent, briefings, nudges });
  } catch (err) {
    return errorResponse(err);
  }
}

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
