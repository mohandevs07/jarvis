import { pushToUser } from "@/lib/server/push";
import { errorResponse, requireUser } from "@/lib/server/supabase";

/** Sends a test notification to all of the user's devices. */
export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const result = await pushToUser(db, user.id, {
      title: "Jarvis is online 👋",
      body: "Notifications work on this device. I'll ping you when things are due.",
      tag: "jarvis-test",
    });
    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
