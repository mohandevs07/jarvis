"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, supabase } from "@/lib/supabase";
import type { ChatMessage } from "@/lib/types";
import { canListen, canSpeak, listen, speak, startHandsFree, stopSpeaking, type HandsFreeState } from "@/lib/voice";
import { cx, Markdown, Orb, PageHeader } from "./ui";

interface Shown extends ChatMessage {
  actions?: string[];
  error?: boolean;
}

// "read that out loud", "can u read the above message", "say it again" …
const READ_ALOUD =
  /^(?:(?:can|could|will|would)\s+(?:you|u)\s+|pl(?:ea)?se?\s+|pls\s+)?(?:read|say|speak|repeat)\b(?:.*\b(?:aloud|out\s*loud|above|again|(?:that|this|the|your|last)\s+(?:message|reply|answer|one))\b.*|\s+(?:that|it|this)(?:\s+(?:for\s+)?(?:me|mr))?\s*[.!?]*)$/i;

const SUGGESTIONS = [
  "Plan my day",
  "What's on my calendar today?",
  "What's overdue?",
  "Remind me to drink water in 1 hour",
  "Let me tell you about myself",
];

export default function Chat({ onDataChanged }: { onDataChanged: () => void }) {
  const [messages, setMessages] = useState<Shown[] | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Voice: speak replies aloud (remembered per device) and push-to-talk input.
  const [speakOn, setSpeakOn] = useState(
    () =>
      typeof window !== "undefined" &&
      localStorage.getItem("jarvis-speak") === "1",
  );
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  const [micSupported] = useState(() => canListen());
  const [speakSupported] = useState(() => canSpeak());

  // Which message is being read aloud right now (🔊 button under each reply).
  const [playing, setPlaying] = useState<string | number | null>(null);
  async function play(id: string | number, text: string) {
    if (playing === id) {
      stopSpeaking();
      setPlaying(null);
      return;
    }
    setPlaying(id);
    await speak(text);
    setPlaying((cur) => (cur === id ? null : cur));
  }

  function toggleSpeak() {
    const next = !speakOn;
    setSpeakOn(next);
    localStorage.setItem("jarvis-speak", next ? "1" : "0");
    if (!next) stopSpeaking();
  }

  function toggleMic() {
    setVoiceError(null);
    if (listening) {
      stopListening.current?.();
      return;
    }
    stopSpeaking();
    setListening(true);
    stopListening.current = listen({
      onText: (t) => {
        setInput(t);
        resize();
      },
      onDone: (t) => {
        setListening(false);
        stopListening.current = null;
        if (t) send(t, true);
      },
      onError: (m) => {
        setVoiceError(m);
        setListening(false);
      },
    });
  }

  useEffect(() => {
    supabase()
      .from("messages")
      .select("*")
      .order("id", { ascending: false })
      .limit(60)
      .then(({ data }) =>
        setMessages(((data ?? []) as ChatMessage[]).reverse()),
      );
  }, []);

  // Jarvis speaking up on its own: pick up briefings and nudges that arrive while the app is open.
  const lastId = useRef(0);
  useEffect(() => {
    const ids = (messages ?? []).map((m) => m.id).filter((id): id is number => typeof id === "number");
    if (ids.length) lastId.current = Math.max(lastId.current, ...ids);
  }, [messages]);
  const speakRef = useRef(false);
  useEffect(() => {
    if (messages === null) return;
    const timer = setInterval(async () => {
      if (document.hidden || !lastId.current) return;
      const { data } = await supabase()
        .from("messages")
        .select("*")
        .gt("id", lastId.current)
        .order("id")
        .limit(20);
      const fresh = ((data ?? []) as ChatMessage[]).filter((m) => m.kind);
      if (!fresh.length) return;
      lastId.current = Math.max(lastId.current, ...fresh.map((m) => Number(m.id)));
      setMessages((cur) => {
        const have = new Set((cur ?? []).map((m) => m.id));
        return [...(cur ?? []), ...fresh.filter((m) => !have.has(m.id))];
      });
      // A laptop helper that speaks aloud already announces these; don't talk over it.
      const { data: devices } = await supabase().from("devices").select("*");
      const helperSpeaks = (devices ?? []).some(
        (d: { announce?: boolean; last_seen?: string | null }) =>
          d.announce && d.last_seen && Date.now() - new Date(d.last_seen).getTime() < 20_000,
      );
      if (speakRef.current && !helperSpeaks) for (const m of fresh) await play(m.id, m.content);
    }, 20_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages === null]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  async function send(text: string, viaVoice = false) {
    const content = text.trim();
    // Typed messages wait their turn; spoken ones may interrupt ("Jarvis, actually…").
    if (!content || (sending && !viaVoice)) return;
    const myVoiceTurn = viaVoice ? ++voiceTurn.current : 0;
    setInput("");
    resize();
    // "Read that message for me" → read the last reply aloud instead of asking the AI.
    const last = [...(messages ?? [])].reverse().find((m) => m.role === "assistant" && !m.error);
    if (last && content.length < 80 && READ_ALOUD.test(content)) {
      await play(last.id, last.content);
      return;
    }
    let reply: ChatMessage | null = null;
    let laptopAction = false;
    inFlight.current++;
    setSending(true);
    const mine: Shown = {
      id: `tmp-${Date.now()}`,
      role: "user",
      content,
      created_at: new Date().toISOString(),
    };
    setMessages((m) => [...(m ?? []), mine]);
    try {
      const res = await api<{ reply: ChatMessage; actions: string[] }>(
        "/api/chat",
        {
          method: "POST",
          body: JSON.stringify({ message: content }),
        },
      );
      setMessages((m) => [
        ...(m ?? []),
        { ...res.reply, actions: res.actions },
      ]);
      reply = res.reply;
      laptopAction = res.actions.some((a) => a.startsWith("Laptop:"));
      if (res.actions.length) onDataChanged();
    } catch (err) {
      setMessages((m) => [
        ...(m ?? []),
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `I couldn't reach my brain just now: ${err instanceof Error ? err.message : "unknown error"}. Your message is saved, try again in a moment.`,
          created_at: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      inFlight.current--;
      if (!inFlight.current) setSending(false);
    }
    // An interrupted voice request still shows its reply, but doesn't speak over the new one.
    if (viaVoice && myVoiceTurn !== voiceTurn.current) return;
    // Laptop commands always get a spoken "Right away, sir." so you know it heard you.
    if (reply && (speakOn || viaVoice || laptopAction)) await play(reply.id, reply.content);
  }
  const voiceTurn = useRef(0);
  const inFlight = useRef(0);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  // Hands-free: "Jarvis, …" wake word, then keep talking.
  const [handsFree, setHandsFree] = useState<HandsFreeState>("off");
  const [heard, setHeard] = useState("");
  const stopHandsFree = useRef<(() => void) | null>(null);
  useEffect(() => {
    speakRef.current = speakOn || handsFree !== "off";
  }, [speakOn, handsFree]);
  useEffect(() => () => stopHandsFree.current?.(), []);
  function toggleHandsFree() {
    setVoiceError(null);
    if (stopHandsFree.current) {
      stopHandsFree.current();
      stopHandsFree.current = null;
      setHeard("");
      return;
    }
    stopListening.current?.();
    startAppHandsFree();
  }

  async function startAppHandsFree() {
    // If the laptop helper already listens for "Jarvis", two listeners would both answer.
    const { data: devices } = await supabase().from("devices").select("*");
    const laptopHears = (devices ?? []).some(
      (d: { info?: { listening?: boolean } | null; last_seen?: string | null }) =>
        d.info?.listening && d.last_seen && Date.now() - new Date(d.last_seen).getTime() < 20_000,
    );
    if (laptopHears) {
      setVoiceError("Your laptop is already listening for \"Hey Jarvis\" (even with this app closed), so just talk. Hands-free here would answer twice.");
      return;
    }
    stopHandsFree.current = startHandsFree({
      onState: (st) => {
        setHandsFree(st);
        if (st === "sleeping" || st === "thinking") setHeard("");
      },
      onHeard: setHeard,
      onError: (m) => {
        setVoiceError(m);
        stopHandsFree.current = null;
      },
      onCommand: (t) => sendRef.current(t, true),
      onInterrupt: () => {
        voiceTurn.current++; // the request in progress won't speak when it finishes
        setPlaying(null);
      },
    });
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends on laptops; on phones the return key adds a new line and the button sends.
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      window.matchMedia("(pointer: fine)").matches
    ) {
      e.preventDefault();
      send(input);
    }
  }

  function resize() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Jarvis"
        subtitle={
          listening || handsFree === "listening"
            ? "listening…"
            : sending
              ? "thinking…"
              : handsFree === "sleeping"
                ? "hands-free · say \u201cJarvis\u201d"
                : "online"
        }
        right={
          <div className="flex items-center gap-3">
            {speakSupported && (
              <button
                onClick={toggleSpeak}
                aria-label={
                  speakOn ? "Stop reading replies aloud" : "Read replies aloud"
                }
                title={speakOn ? "Voice replies on" : "Voice replies off"}
                className={cx(
                  "rounded-full p-2 transition",
                  speakOn
                    ? "bg-accent/15 text-accent"
                    : "text-muted hover:text-slate-200",
                )}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M11 5L6 9H3v6h3l5 4V5z" />
                  {speakOn ? (
                    <path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" />
                  ) : (
                    <path d="M22 9l-6 6M16 9l6 6" />
                  )}
                </svg>
              </button>
            )}
            {micSupported && (
              <button
                onClick={toggleHandsFree}
                aria-label={handsFree !== "off" ? "Turn hands-free off" : "Turn hands-free on"}
                title={handsFree !== "off" ? "Hands-free on: say \u201cJarvis\u201d" : "Hands-free (wake word)"}
                className={cx(
                  "rounded-full p-2 transition",
                  handsFree !== "off" ? "bg-accent/15 text-accent" : "text-muted hover:text-slate-200",
                )}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 14v-2a9 9 0 0 1 18 0v2" />
                  <path d="M21 16a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2zM3 16a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z" />
                </svg>
              </button>
            )}
            <Orb size={28} pulse={sending || listening || handsFree === "listening" || handsFree === "thinking"} />
          </div>
        }
      />

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-3 px-4 py-4">
          {messages?.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <Orb size={56} />
              <h2 className="text-xl font-semibold">Hey! I&apos;m Jarvis.</h2>
              <p className="max-w-sm text-sm text-muted">
                Tell me what&apos;s on your plate and I&apos;ll keep track of
                it, remind you on time, and help you get it done. The more you
                tell me about yourself, the better I get.
              </p>
            </div>
          )}

          {messages?.map((m) => (
            <div
              key={m.id}
              className={cx(
                "flex",
                m.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              <div className="max-w-[85%]">
                <div
                  className={cx(
                    "rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed",
                    m.role === "user"
                      ? "whitespace-pre-wrap rounded-br-md bg-accent text-ink"
                      : cx(
                          "rounded-bl-md border bg-panel",
                          m.error
                            ? "border-red-500/40 text-red-200"
                            : "border-line",
                        ),
                  )}
                >
                  {m.role === "user" ? (
                    m.content
                  ) : (
                    <Markdown text={m.content} />
                  )}
                </div>
                {m.role === "assistant" && !m.error && speakSupported && (
                  <button
                    onClick={() => play(m.id, m.content)}
                    aria-label={playing === m.id ? "Stop reading" : "Read aloud"}
                    title={playing === m.id ? "Stop" : "Read aloud"}
                    className={cx(
                      "mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs transition",
                      playing === m.id
                        ? "bg-accent/15 text-accent"
                        : "text-muted hover:bg-panel hover:text-slate-200",
                    )}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      {playing === m.id ? (
                        <rect x="6" y="6" width="12" height="12" rx="2" />
                      ) : (
                        <>
                          <path d="M11 5 6 9H2v6h4l5 4V5z" />
                          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                        </>
                      )}
                    </svg>
                    {playing === m.id ? "Stop" : "Listen"}
                  </button>
                )}
                {!!m.actions?.length && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.actions.map((a, i) => (
                      <span
                        key={i}
                        className="rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-xs text-accent"
                      >
                        ✓ {a}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {sending && (
            <div className="flex justify-start">
              <div className="typing flex gap-1 rounded-2xl rounded-bl-md border border-line bg-panel px-4 py-3.5">
                <span className="h-2 w-2 rounded-full bg-accent" />
                <span className="h-2 w-2 rounded-full bg-accent" />
                <span className="h-2 w-2 rounded-full bg-accent" />
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="border-t border-line/60 bg-ink">
        <div className="mx-auto max-w-3xl px-3 pb-2 pt-2">
          {messages !== null && messages.length < 4 && !sending && (
            <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="shrink-0 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-slate-300 hover:border-accent/50"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {voiceError && (
            <p className="mb-2 text-xs text-red-300">{voiceError}</p>
          )}
          {handsFree !== "off" && (
            <p className="mb-2 flex items-center gap-2 text-xs text-accent">
              <span className={cx("h-2 w-2 rounded-full bg-accent", handsFree === "listening" && "animate-pulse")} />
              {handsFree === "listening"
                ? heard || "Listening…"
                : handsFree === "thinking"
                  ? "Thinking…"
                  : "Hands-free is on. Say \u201cJarvis\u201d, then your request. Keep this window open."}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex items-end gap-2"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                resize();
              }}
              onKeyDown={onKey}
              placeholder={
                listening ? "Listening… speak now" : "Message Jarvis…"
              }
              className="max-h-40 min-h-[44px] flex-1 resize-none rounded-2xl border border-line bg-panel-2 px-4 py-2.5 text-[15px] outline-none placeholder:text-muted focus:border-accent/70"
            />
            {micSupported && (listening || !input.trim()) ? (
              <button
                type="button"
                onClick={toggleMic}
                disabled={sending}
                aria-label={listening ? "Stop listening" : "Talk to Jarvis"}
                className={cx(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-40",
                  listening
                    ? "animate-pulse bg-rose-500 text-white"
                    : "bg-accent text-ink",
                )}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {listening ? (
                    <rect x="7" y="7" width="10" height="10" rx="2" />
                  ) : (
                    <>
                      <rect x="9" y="3" width="6" height="12" rx="3" />
                      <path d="M5 11a7 7 0 0014 0M12 18v3" />
                    </>
                  )}
                </svg>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || sending}
                aria-label="Send"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-ink transition active:scale-95 disabled:opacity-40"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
