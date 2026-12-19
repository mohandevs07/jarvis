import { sendBriefing } from "@/lib/server/briefing";
import { errorResponse, requireUser } from "@/lib/server/supabase";

export const maxDuration = 60;

/** "Send me my briefing now" button: builds the briefing, saves it to chat and pushes it. */
export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const { data: profile, error } = await db
      .from("profiles")
      .select("id, display_name, about, timezone, briefing_time, last_briefing_on")
      .eq("id", user.id)
      .single();
    if (error) throw error;
    const text = await sendBriefing(db, profile);
    return Response.json({ text });
  } catch (err) {
    return errorResponse(err);
  }
}
