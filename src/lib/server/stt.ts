import "server-only";
import { GoogleGenAI } from "@google/genai";

const STT_TIMEOUT_MS = 20_000;

/**
 * Turns a short WAV recording into text. Groq's Whisper first (free, fast, good with Indian
 * English and Hinglish), then Gemini as a backup. The prompt nudges both to spell "Jarvis".
 */
export async function transcribe(wav: ArrayBuffer): Promise<string> {
  const errors: string[] = [];
  if (process.env.GROQ_API_KEY) {
    try {
      const form = new FormData();
      form.append("file", new Blob([wav], { type: "audio/wav" }), "speech.wav");
      form.append("model", process.env.STT_MODEL || "whisper-large-v3-turbo");
      form.append("prompt", "Jarvis, open Notepad. Jarvis, what's on my calendar today?");
      form.append("response_format", "json");
      form.append("temperature", "0");
      const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(STT_TIMEOUT_MS),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
      if (res.ok) return (data.text ?? "").trim();
      errors.push(`Groq: ${data.error?.message ?? res.status}`);
    } catch (err) {
      errors.push(`Groq: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (process.env.GEMINI_API_KEY) {
    const model =
      (process.env.AI_MODELS ?? "")
        .split(",")
        .map((s) => s.trim())
        .find((m) => m.startsWith("gemini:"))
        ?.slice(7) || "gemini-2.5-flash";
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: STT_TIMEOUT_MS } });
      const res = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "audio/wav", data: Buffer.from(wav).toString("base64") } },
              {
                text: "Transcribe exactly what the person says in this recording. The assistant is called Jarvis. Reply with only the words, nothing else. If nobody speaks, reply with nothing.",
              },
            ],
          },
        ],
      });
      return (res.text ?? "").trim();
    } catch (err) {
      errors.push(`Gemini: ${err instanceof Error ? err.message : err}`);
    }
  }
  throw new Error(errors.length ? `Couldn't understand the audio (${errors.join("; ")})` : "No speech-to-text configured. Add GROQ_API_KEY.");
}
