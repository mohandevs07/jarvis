import { chatTurn } from "@/lib/server/chat";
import { deviceUser } from "@/lib/server/device-auth";
import { transcribe } from "@/lib/server/stt";
import { errorResponse, HttpError } from "@/lib/server/supabase";
import { WAKE_WORD, STOP_WORDS } from "@/lib/wake";

export const maxDuration = 60;

const MAX_BYTES = 4_000_000; // ~2 minutes of 16 kHz mono audio; Vercel's limit is 4.5 MB

/**
 * The laptop helper heard "Jarvis…": it posts the recording (WAV) here with its device token.
 * We turn it into text, run a normal chat turn as the laptop's owner (laptop actions included),
 * and return the reply for the helper to say out loud. The exchange also shows in the app's chat.
 */
export async function POST(req: Request) {
  let end: (() => Promise<void>) | null = null;
  try {
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_BYTES) throw new HttpError(413, "Recording too long");
    const auth = await deviceUser(req);
    end = auth.end;
    const wav = await req.arrayBuffer();
    if (wav.byteLength < 1000) return Response.json({ heard: "", reply: "" });
    if (wav.byteLength > MAX_BYTES) throw new HttpError(413, "Recording too long");

    const heard = await transcribe(wav);
    // Keep what came after the last "Jarvis"; Whisper sometimes adds stock phrases to silence.
    const parts = heard.split(new RegExp(WAKE_WORD.source, "gi"));
    const text = (parts.length > 1 ? parts[parts.length - 1] : heard).replace(/^[\s,.!?-]+/, "").trim();
    if (!text || text.length < 2 || /^(thank you|thanks for watching|you)[.!]?$/i.test(text)) {
      return Response.json({ heard, reply: "", listen: true });
    }
    if (STOP_WORDS.test(text)) return Response.json({ heard, reply: "" });

    const result = await chatTurn(auth.user, auth.db, text, { voice: true });
    return Response.json({ heard: text, reply: result.reply.content, actions: result.actions });
  } catch (err) {
    return errorResponse(err);
  } finally {
    await end?.();
  }
}
