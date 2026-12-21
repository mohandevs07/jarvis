import { chatTurn } from "@/lib/server/chat";
import { errorResponse, requireUser } from "@/lib/server/supabase";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const { message } = (await req.json()) as { message?: string };
    const text = message?.trim();
    if (!text) return Response.json({ error: "Empty message" }, { status: 400 });
    if (text.length > 8000) return Response.json({ error: "Message too long" }, { status: 400 });
    return Response.json(await chatTurn(user, db, text));
  } catch (err) {
    return errorResponse(err);
  }
}
