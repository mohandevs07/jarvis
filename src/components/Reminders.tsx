"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { Reminder } from "@/lib/types";
import { formatWhen } from "@/lib/time";
import NotificationToggle from "./NotificationToggle";
import { Button, Card, Input, PageHeader, SectionTitle } from "./ui";

async function fetchReminders(): Promise<Reminder[]> {
  const { data } = await supabase().from("reminders").select("*").order("remind_at", { ascending: true }).limit(300);
  return (data ?? []) as Reminder[];
}

export default function Reminders() {
  const [items, setItems] = useState<Reminder[] | null>(null);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");

  const load = useCallback(() => fetchReminders().then(setItems), []);

  useEffect(() => {
    let active = true;
    fetchReminders().then((r) => active && setItems(r));
    return () => {
      active = false;
    };
  }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !when) return;
    const at = new Date(when);
    if (at < new Date()) return alert("That time has already passed.");
    const { error } = await supabase().from("reminders").insert({ title: title.trim(), remind_at: at.toISOString() });
    if (error) return alert(error.message);
    setTitle("");
    setWhen("");
    load();
  }

  async function remove(id: string) {
    await supabase().from("reminders").delete().eq("id", id);
    load();
  }

  const upcoming = (items ?? []).filter((r) => !r.sent_at);
  const past = (items ?? []).filter((r) => r.sent_at).reverse().slice(0, 20);

  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <PageHeader title="Reminders" subtitle={items ? `${upcoming.length} upcoming` : "loading…"} />
      <div className="mx-auto max-w-3xl space-y-3 px-4 pb-10 pt-4">
        <NotificationToggle compact />
        <form onSubmit={add} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto]">
          <Input placeholder="Remind me to…" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When" />
          <Button type="submit" disabled={!title.trim() || !when}>
            Add
          </Button>
        </form>
        <p className="px-1 text-xs text-muted">Tip: you can also just tell Jarvis &quot;remind me to call mom at 7&quot;.</p>

        <SectionTitle>Upcoming</SectionTitle>
        {upcoming.length === 0 && <p className="px-1 text-sm text-muted">No reminders scheduled.</p>}
        <div className="space-y-2">
          {upcoming.map((r) => (
            <Card key={r.id} className="flex items-center justify-between gap-3 p-3.5">
              <div className="min-w-0">
                <div className="truncate text-[15px]">{r.title}</div>
                <div className="text-xs text-muted">
                  {formatWhen(r.remind_at)}
                  {r.body ? ` · ${r.body}` : ""}
                </div>
              </div>
              <button onClick={() => remove(r.id)} className="shrink-0 text-xs text-muted hover:text-red-300">
                Cancel
              </button>
            </Card>
          ))}
        </div>

        {past.length > 0 && (
          <>
            <SectionTitle>Recently sent</SectionTitle>
            <div className="space-y-1.5">
              {past.map((r) => (
                <div key={r.id} className="flex justify-between px-1 text-sm text-muted">
                  <span className="truncate">{r.title}</span>
                  <span className="shrink-0 pl-3 text-xs">{formatWhen(r.remind_at)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
