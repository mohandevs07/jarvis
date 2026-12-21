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

let speakToken = 0;

/** Splits text into sentence-sized pieces. Chrome stops long utterances after ~15 s without telling us. */
function chunks(text: string, max = 180): string[] {
  const parts = text.match(/[^.!?;:\n]+[.!?;:]*|\n+/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    if ((cur + " " + p).length > max && cur) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur} ${p}` : p;
    while (cur.length > max) {
      const cut = cur.lastIndexOf(" ", max) > 40 ? cur.lastIndexOf(" ", max) : max;
      out.push(cur.slice(0, cut));
      cur = cur.slice(cut).trim();
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Speaks text; resolves when it finishes, is stopped, or gets stuck (never hangs). */
export async function speak(text: string, pref: VoicePref = getVoicePref()): Promise<void> {
  if (!canSpeak()) return;
  stopSpeaking();
  const token = ++speakToken;
  const lang = navigator.language || "en-IN";
  const list = await voices();
  // The chosen voice, else a natural-sounding voice in the user's language, then any English one.
  const pick =
    (pref.voice ? list.find((v) => v.voiceURI === pref.voice) : undefined) ??
    list.find((v) => v.lang === lang && /natural|neural|google/i.test(v.name)) ??
    list.find((v) => v.lang === lang) ??
    list.find((v) => v.lang.startsWith("en") && /natural|neural|google/i.test(v.name)) ??
    list.find((v) => v.lang.startsWith("en"));
  // Chrome sometimes ignores speak() right after cancel(); a short pause avoids that.
  await new Promise((r) => setTimeout(r, 60));
  for (const piece of chunks(toSpeech(text))) {
    if (token !== speakToken) return; // stopped or replaced
    const utter = new SpeechSynthesisUtterance(piece);
    if (pick) utter.voice = pick;
    utter.lang = pick?.lang ?? lang;
    utter.rate = pref.rate;
    utter.pitch = pref.pitch;
    await new Promise<void>((resolve) => {
      // Safety net: if the browser never fires onend, move on anyway.
      const limit = setTimeout(done, 4000 + (piece.length * 110) / Math.max(pref.rate, 0.5));
      function done() {
        clearTimeout(limit);
        resolve();
      }
      utter.onend = done;
      utter.onerror = done;
      speechSynthesis.speak(utter);
      if (speechSynthesis.paused) speechSynthesis.resume();
    });
  }
}

export function stopSpeaking() {
  speakToken++;
  if (canSpeak()) speechSynthesis.cancel();
}

/* ---------- Hands-free: "Jarvis, …" wake word + follow-up conversation ---------- */

export type HandsFreeState = "sleeping" | "listening" | "thinking" | "speaking" | "off";

const WAKE = /\b(?:hey\s+|ok\s+|okay\s+|hi\s+)?(?:jarvis|jarvi|javis|jervis|jarves|jarvish|jaarvis|jarwis|jaavis|travis)\b[\s,.!?:-]*/i;
const FOLLOW_UP_MS = 10_000;
const COMMAND_SILENCE_MS = 1400; // after the wake word, wait this long for silence before acting
const WATCHDOG_MS = 8000;

/**
 * Listens continuously while the app is open. Say "Jarvis" (alone or followed by a request).
 * After Jarvis answers, you have a few seconds to keep talking without the wake word.
 * While Jarvis is thinking or talking it still listens for its name: say "Jarvis, …" again to
 * interrupt it, and it stops talking and answers the new request instead.
 * A watchdog restarts the mic whenever the browser silently stops it.
 * Returns stop().
 */
export function startHandsFree(opts: {
  onCommand: (text: string) => Promise<void>;
  /** Called when a new request interrupts the one in progress. */
  onInterrupt?: () => void;
  onState: (s: HandsFreeState) => void;
  onHeard?: (text: string) => void;
  onError: (message: string) => void;
}): () => void {
  const Found = recognitionCtor();
  if (!Found) {
    opts.onError("Hands-free needs Chrome or Edge.");
    return () => {};
  }
  const Ctor: RecognitionCtor = Found;
  let active = true;
  let busy = false; // a request is being answered (thinking or speaking)
  let job = 0; // which request is current; older ones can't change state when they finish
  let running = false; // recognition is actually started
  let awakeUntil = 0; // follow-up window: no wake word needed until this time
  let rec: Recognition | null = null;
  let pending = ""; // command text heard so far (after the wake word)
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let lastEvent = Date.now();

  const setState = (s: HandsFreeState) => opts.onState(s);
  const awake = () => Date.now() < awakeUntil;

  async function handle(command: string) {
    const mine = ++job;
    if (busy) {
      // Interrupt: stop talking and answer the new request.
      stopSpeaking();
      opts.onInterrupt?.();
    }
    busy = true;
    pending = "";
    if (pendingTimer) clearTimeout(pendingTimer);
    restart(); // fresh transcript, so the words just heard can't trigger again
    setState("thinking");
    try {
      await opts.onCommand(command);
    } catch {
      /* the chat shows the error */
    } finally {
      if (mine === job) {
        busy = false;
        awakeUntil = Date.now() + FOLLOW_UP_MS;
        restart(); // drop anything the mic picked up of Jarvis's own voice
        setState("listening");
      }
    }
  }

  // Act once the person stops talking, so "Jarvis … open notepad and type hello" isn't cut short.
  function queue(command: string, final: boolean) {
    pending = command;
    opts.onHeard?.(command);
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => pending.length > 1 && handle(pending), final ? COMMAND_SILENCE_MS / 2 : COMMAND_SILENCE_MS);
  }

  function stopRec() {
    const r = rec;
    rec = null;
    running = false;
    try {
      r?.abort();
    } catch {
      /* already stopped */
    }
  }

  function restart() {
    stopRec();
    if (active) setTimeout(begin, 120);
  }

  function begin() {
    if (!active || running) return;
    const r = new Ctor();
    rec = r;
    r.lang = navigator.language || "en-IN";
    r.interimResults = true;
    r.continuous = true;
    if (!busy) setState(awake() ? "listening" : "sleeping");
    r.onresult = (e) => {
      if (rec !== r) return;
      lastEvent = Date.now();
      // Look at everything heard in this session, so a wake word split across results still counts.
      let all = "";
      let lastFinal = true;
      for (let i = 0; i < e.results.length; i++) {
        all += " " + e.results[i][0].transcript;
        lastFinal = e.results[i].isFinal;
      }
      all = all.trim();
      const m = [...all.matchAll(new RegExp(WAKE, "gi"))].pop();
      if (m) {
        const command = all.slice((m.index ?? 0) + m[0].length).trim();
        if (command.length > 1) {
          if (busy) stopSpeaking(); // stop talking as soon as it hears its name
          setState("listening");
          queue(command, lastFinal);
        } else if (lastFinal) {
          // Just "Jarvis": stop whatever it's doing and wait for the request.
          if (busy) {
            job++; // the old request finishes silently
            busy = false;
            stopSpeaking();
            opts.onInterrupt?.();
          }
          awakeUntil = Date.now() + FOLLOW_UP_MS;
          opts.onHeard?.("");
          setState("listening");
          stopRec();
          speak("Yes?").finally(() => active && setTimeout(begin, 100));
        }
      } else if (!busy && awake()) {
        const latest = e.results[e.results.length - 1];
        const text = latest[0].transcript.trim();
        if (text.length > 1) {
          setState("listening");
          queue(text, latest.isFinal);
        }
      } else if (!busy && lastFinal) {
        setState("sleeping");
      }
    };
    r.onerror = (e) => {
      if (rec !== r) return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        active = false;
        setState("off");
        opts.onError("Microphone access was blocked. Allow it in your browser settings.");
      } else if (e.error === "audio-capture") {
        opts.onError("No microphone found. Check that one is connected.");
      }
    };
    // Chrome ends continuous sessions now and then (silence, network blips); quietly start again.
    r.onend = () => {
      if (rec !== r) return;
      running = false;
      rec = null;
      if (active) setTimeout(begin, 250);
    };
    try {
      r.start();
      running = true;
      lastEvent = Date.now();
    } catch {
      rec = null;
      running = false;
      setTimeout(begin, 800);
    }
  }

  // Watchdog: some browsers stop listening without firing onend. Restart if we've gone quiet.
  const watchdog = setInterval(() => {
    if (!active) return;
    if (!running) begin();
    else if (Date.now() - lastEvent > 60_000) restart();
  }, WATCHDOG_MS);

  // Coming back to the tab/window: make sure the mic is on.
  const onVisible = () => !document.hidden && active && !running && begin();
  document.addEventListener("visibilitychange", onVisible);

  begin();
  return () => {
    active = false;
    job++;
    clearInterval(watchdog);
    if (pendingTimer) clearTimeout(pendingTimer);
    document.removeEventListener("visibilitychange", onVisible);
    stopRec();
    stopSpeaking();
    setState("off");
  };
}
