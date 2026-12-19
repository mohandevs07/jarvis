import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoogleClient } from "./google";
import { pushToUser } from "./push";

/**
 * Jarvis speaking up on its own. Runs every minute from the cron job:
 * - a task is due within the next hour (once), and again when it's due now
 * - a calendar event starts in the next 15 minutes (checked every 5 minutes to save Google calls)
 * Each nudge is recorded in `nudges`, so it is never sent twice. No AI call: nudges are free and instant.
 */
export async function sendNudges(db: SupabaseClient, now = new Date()) {
  const { data: profiles, error } = await db
    .from("profiles")
    .select("id, timezone, nudges_enabled")
    .eq("nudges_enabled", true);
  if (error) {
    // Column missing = v3.sql not run yet. Stay quiet instead of failing the cron job.
    if (/nudges_enabled/.test(error.message)) return 0;
    throw error;
  }

  const ids = (profiles ?? []).map((p) => p.id);
  if (!ids.length) return 0;
  const soon = new Date(now.getTime() + 60 * 60_000).toISOString();
  const justNow = new Date(now.getTime() - 5 * 60_000).toISOString();
  const { data: tasks } = await db
    .from("tasks")
    .select("id, user_id, title, due_at")
    .in("user_id", ids)
    .eq("status", "todo")
    .gte("due_at", justNow)
    .lte("due_at", soon);

  const pending: { user: string; key: string; title: string; body: string; url: string }[] = [];
  for (const t of tasks ?? []) {
    const mins = Math.round((new Date(t.due_at).getTime() - now.getTime()) / 60_000);
    if (mins <= 0) {
      pending.push({
        user: t.user_id,
        key: `task-due:${t.id}:${t.due_at}`,
        title: `⚠️ Due now: ${t.title}`,
        body: "Done already? Tell me and I'll tick it off.",
        url: "/?tab=tasks",
      });
    } else {
      pending.push({
        user: t.user_id,
        key: `task-soon:${t.id}:${t.due_at}`,
        title: `⏳ ${t.title}`,
        body: `Due in ${mins} min.`,
        url: "/?tab=tasks",
      });
    }
  }

  if (now.getUTCMinutes() % 5 === 0) {
    const tz = new Map((profiles ?? []).map((p) => [p.id, p.timezone || "UTC"]));
    const { data: conns } = await db.from("google_connections").select("user_id").in("user_id", ids);
    for (const c of conns ?? []) {
      try {
        const google = await GoogleClient.forUser(c.user_id, tz.get(c.user_id)!, db);
        if (!google) continue;
        const events = await google.listEvents(now.toISOString(), new Date(now.getTime() + 16 * 60_000).toISOString(), 5);
        for (const e of events) {
          if (e.all_day || !e.start || new Date(e.start) < now) continue;
          const mins = Math.max(1, Math.round((new Date(e.start).getTime() - now.getTime()) / 60_000));
          pending.push({
            user: c.user_id,
            key: `event:${e.id}:${e.start}`,
            title: `📅 ${e.title} in ${mins} min`,
            body: [e.location, e.link && "Meeting link in your calendar"].filter(Boolean).join(" · ") || "Time to get ready.",
            url: "/",
          });
        }
      } catch (err) {
        console.error("[jarvis] event nudges failed", c.user_id, err);
      }
    }
  }

  let sent = 0;
  for (const n of pending) {
    // Claim it first: if the key already exists, nothing comes back and we skip it.
    const { data: claimed } = await db
      .from("nudges")
      .upsert({ user_id: n.user, key: n.key }, { onConflict: "user_id,key", ignoreDuplicates: true })
      .select("key");
    if (!claimed?.length) continue;
    try {
      await db.from("messages").insert({ user_id: n.user, role: "assistant", content: `**${n.title}**\n${n.body}`, kind: "nudge" });
      const res = await pushToUser(db, n.user, { title: n.title, body: n.body, url: n.url, tag: n.key });
      sent += res.sent;
    } catch (err) {
      console.error("[jarvis] nudge failed", n.key, err);
    }
  }
  return sent;
}
