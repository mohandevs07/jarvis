"use client";

/* Free, built-in browser voice: SpeechRecognition (speech → text) and speechSynthesis (text → speech). */

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canListen = () => !!recognitionCtor();
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

/**
 * Starts listening. Calls onText with the live transcript and onDone with the final text.
 * Returns a stop() function.
 */
export function listen(opts: {
  onText: (text: string) => void;
  onDone: (text: string) => void;
  onError: (message: string) => void;
}): () => void {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    opts.onError("Voice input isn't supported in this browser. Try Chrome.");
    return () => {};
  }
  const rec = new Ctor();
  rec.lang = navigator.language || "en-IN";
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = "";
  let latest = "";
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    latest = (finalText + interim).trim();
    opts.onText(latest);
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    opts.onError(
      e.error === "not-allowed" ? "Microphone access was blocked. Allow it in your browser settings." : `Voice error: ${e.error}`,
    );
  };
  rec.onend = () => opts.onDone((finalText || latest).trim());
  rec.start();
  return () => rec.stop();
}

/** Turns a markdown reply into something pleasant to hear. */
export function toSpeech(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " (I've put the code on screen.) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/[*_#>]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;
export function voices() {
  voicesReady ??= new Promise((resolve) => {
    const list = speechSynthesis.getVoices();
    if (list.length) return resolve(list);
    speechSynthesis.onvoiceschanged = () => resolve(speechSynthesis.getVoices());
    setTimeout(() => resolve(speechSynthesis.getVoices()), 1500);
  });
  return voicesReady;
}

export interface VoicePref {
  voice: string; // voiceURI, "" = automatic
  rate: number;
  pitch: number;
}
const PREF_KEY = "jarvis-voice";
export function getVoicePref(): VoicePref {
  const d = { voice: "", rate: 1.03, pitch: 1 };
  if (typeof window === "undefined") return d;
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(PREF_KEY) || "{}") };
  } catch {
    return d;
  }
}
export function setVoicePref(p: VoicePref) {
  localStorage.setItem(PREF_KEY, JSON.stringify(p));
}

/** Speaks text; resolves when it finishes or is stopped. */
export async function speak(text: string, pref: VoicePref = getVoicePref()): Promise<void> {
  if (!canSpeak()) return;
  stopSpeaking();
  const utter = new SpeechSynthesisUtterance(toSpeech(text));
  const lang = navigator.language || "en-IN";
  const list = await voices();
  // The chosen voice, else a natural-sounding voice in the user's language, then any English one.
  const pick =
    (pref.voice ? list.find((v) => v.voiceURI === pref.voice) : undefined) ??
    list.find((v) => v.lang === lang && /natural|neural|google/i.test(v.name)) ??
    list.find((v) => v.lang === lang) ??
    list.find((v) => v.lang.startsWith("en") && /natural|neural|google/i.test(v.name)) ??
    list.find((v) => v.lang.startsWith("en"));
  if (pick) utter.voice = pick;
  utter.lang = pick?.lang ?? lang;
  utter.rate = pref.rate;
  utter.pitch = pref.pitch;
  return new Promise((resolve) => {
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    speechSynthesis.speak(utter);
  });
}

export function stopSpeaking() {
  if (canSpeak()) speechSynthesis.cancel();
}
