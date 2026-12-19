"use client";

import { useState } from "react";
import { api, supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/types";
import { Button, Card, cx, Input } from "./ui";

/** Morning briefing settings: on/off, time, and "send one now". */
export default function BriefingCard({ profile, onChange }: { profile: Profile; onChange: (p: Profile) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const supported = profile.briefing_time !== undefined; // column exists (v2 SQL was run)
  const enabled = profile.briefing_enabled ?? true;
  const time = (profile.briefing_time ?? "08:00").slice(0, 5);

  async function save(patch: Partial<Profile>) {
    const next = { ...profile, ...patch };
    onChange(next);
    const { error } = await supabase().from("profiles").update(patch).eq("id", profile.id);
    setMsg(error ? error.message : "Saved ✓");
    setTimeout(() => setMsg(null), 2000);
  }

  async function sendNow() {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/briefing", { method: "POST" });
      setMsg("Sent! Check your notifications and the Chat tab.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't send it");
    } finally {
      setBusy(false);
    }
  }

  if (!supported) {
    return (
      <Card>
        <p className="text-sm text-muted">
          Run <code className="rounded bg-black/30 px-1">supabase/v2.sql</code> in Supabase to turn on morning briefings.
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Morning briefing</div>
          <div className="text-xs text-muted">A daily notification with your day&apos;s plan, events and important emails.</div>
        </div>
        <button
          role="switch"
          aria-checked={enabled}
          aria-label="Morning briefing"
          onClick={() => save({ briefing_enabled: !enabled })}
          className={cx("relative h-7 w-12 shrink-0 rounded-full transition", enabled ? "bg-accent" : "bg-line")}
        >
          <span className={cx("absolute top-1 h-5 w-5 rounded-full bg-white transition-all", enabled ? "left-6" : "left-1")} />
        </button>
      </div>
      {enabled && (
        <label className="flex items-center justify-between gap-3">
          <span className="whitespace-nowrap text-sm text-slate-300">Send it at</span>
          <Input
            type="time"
            value={time}
            onChange={(e) => e.target.value && save({ briefing_time: `${e.target.value}:00` })}
            className="w-36"
          />
        </label>
      )}
      {profile.nudges_enabled !== undefined && (
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <div>
            <div className="text-sm font-medium">Heads-up nudges</div>
            <div className="text-xs text-muted">Jarvis pings you before deadlines and 15 min before calendar events.</div>
          </div>
          <button
            role="switch"
            aria-checked={profile.nudges_enabled}
            aria-label="Heads-up nudges"
            onClick={() => save({ nudges_enabled: !profile.nudges_enabled })}
            className={cx("relative h-7 w-12 shrink-0 rounded-full transition", profile.nudges_enabled ? "bg-accent" : "bg-line")}
          >
            <span
              className={cx("absolute top-1 h-5 w-5 rounded-full bg-white transition-all", profile.nudges_enabled ? "left-6" : "left-1")}
            />
          </button>
        </div>
      )}
      <Button variant="ghost" className="w-full" disabled={busy} onClick={sendNow}>
        {busy ? "Writing your briefing…" : "Send me a briefing now"}
      </Button>
      {msg && <p className="text-xs text-accent">{msg}</p>}
    </Card>
  );
}
