import { pairDevice } from "@/lib/server/laptop";
import { adminClient, errorResponse, requireUser } from "@/lib/server/supabase";

/** Pair a new laptop: returns a one-time code for the Jarvis Helper app. */
export async function POST(req: Request) {
  try {
    const { user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim() : "Laptop";
    return Response.json(await pairDevice(adminClient(), user.id, name));
  } catch (err) {
    return errorResponse(err);
  }
}
