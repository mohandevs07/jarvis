"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, supabase } from "@/lib/supabase";
import type { ChatMessage } from "@/lib/types";
import { cx, Markdown, Orb, PageHeader } from "./ui";

interface Shown extends ChatMessage {
  actions?: string[];
  error?: boolean;
}

const SUGGESTIONS = [
  "Plan my day",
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

  useEffect(() => {
    supabase()
      .from("messages")
      .select("id, role, content, created_at")
      .order("id", { ascending: false })
      .limit(60)
      .then(({ data }) => setMessages(((data ?? []) as ChatMessage[]).reverse()));
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || sending) return;
    setInput("");
    resize();
    setSending(true);
    const mine: Shown = { id: `tmp-${Date.now()}`, role: "user", content, created_at: new Date().toISOString() };
    setMessages((m) => [...(m ?? []), mine]);
    try {
      const res = await api<{ reply: ChatMessage; actions: string[] }>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: content }),
      });
      setMessages((m) => [...(m ?? []), { ...res.reply, actions: res.actions }]);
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
      setSending(false);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends on laptops; on phones the return key adds a new line and the button sends.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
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
      <PageHeader title="Jarvis" subtitle={sending ? "thinking…" : "online"} right={<Orb size={28} pulse={sending} />} />

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-3 px-4 py-4">
          {messages?.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <Orb size={56} />
              <h2 className="text-xl font-semibold">Hey! I&apos;m Jarvis.</h2>
              <p className="max-w-sm text-sm text-muted">
                Tell me what&apos;s on your plate and I&apos;ll keep track of it, remind you on time, and help you get it done.
                The more you tell me about yourself, the better I get.
              </p>
            </div>
          )}

          {messages?.map((m) => (
            <div key={m.id} className={cx("flex", m.role === "user" ? "justify-end" : "justify-start")}>
              <div className="max-w-[85%]">
                <div
                  className={cx(
                    "rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed",
                    m.role === "user"
                      ? "whitespace-pre-wrap rounded-br-md bg-accent text-ink"
                      : cx("rounded-bl-md border bg-panel", m.error ? "border-red-500/40 text-red-200" : "border-line"),
                  )}
                >
                  {m.role === "user" ? m.content : <Markdown text={m.content} />}
                </div>
                {!!m.actions?.length && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.actions.map((a, i) => (
                      <span key={i} className="rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-xs text-accent">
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
              placeholder="Message Jarvis…"
              className="max-h-40 min-h-[44px] flex-1 resize-none rounded-2xl border border-line bg-panel-2 px-4 py-2.5 text-[15px] outline-none placeholder:text-muted focus:border-accent/70"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              aria-label="Send"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-ink transition active:scale-95 disabled:opacity-40"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
