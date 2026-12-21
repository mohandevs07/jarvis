"use client";

import { useEffect, useState } from "react";
import { api, supabase } from "@/lib/supabase";
import { Button, Card, cx } from "./ui";

interface Device {
  id: string;
  name: string;
  last_seen: string | null;
  info: {
    os?: string;
    helper?: string;
    full_control?: boolean;
    listening?: boolean;
    listen_state?: string;
    listen_error?: string | null;
  } | null;
  announce?: boolean; // arrives with v4.sql
}

const online = (d: Device, now: number) => !!d.last_seen && now - new Date(d.last_seen).getTime() < 20_000;

async function loadDevices(): Promise<Device[] | "missing"> {
  const { data, error } = await supabase().from("devices").select("*").order("created_at");
  if (error) return "missing";
  return (data ?? []) as Device[];
}

/** Pair a laptop with the Jarvis Helper app so Jarvis can open apps, play music, change volume… */
export default function LaptopCard() {
  const [devices, setDevices] = useState<Device[] | "missing" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      loadDevices().then((d) => {
        if (!alive) return;
        setDevices(d);
        setNow(Date.now());
      });
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  async function pairLaptop() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ code: string }>("/api/devices", { method: "POST", body: JSON.stringify({ name: "Laptop" }) });
      setCode(res.code);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't create a pairing code");
    } finally {
      setBusy(false);
    }
  }

  async function toggleAnnounce(d: Device) {
    const announce = !d.announce;
    setDevices((cur) => (Array.isArray(cur) ? cur.map((x) => (x.id === d.id ? { ...x, announce } : x)) : cur));
    const { error } = await supabase().from("devices").update({ announce }).eq("id", d.id);
    if (error) setMsg(error.message);
  }

  async function remove(d: Device) {
    if (!confirm(`Remove ${d.name}? Jarvis won't be able to control it until you pair it again.`)) return;
    await supabase().from("devices").delete().eq("id", d.id);
    setDevices((cur) => (Array.isArray(cur) ? cur.filter((x) => x.id !== d.id) : cur));
  }

  if (devices === "missing") {
    return (
      <Card>
        <p className="text-sm text-muted">
          Almost there: run <code className="text-accent">supabase/v3.sql</code> in Supabase (SQL Editor) to turn on laptop control.
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-3">
      <div>
        <div className="text-sm font-medium">Control your laptop</div>
        <div className="text-xs text-muted">
          Say things like &ldquo;open VS Code&rdquo;, &ldquo;play lofi on YouTube&rdquo;, &ldquo;volume 40&rdquo; or &ldquo;how&apos;s my battery?&rdquo;.
          A small free helper app runs on the laptop and updates itself. By default it only does a fixed list of safe things; to let Jarvis run any command, run <code className="text-accent">python jarvis-helper.py --full-control on</code> on the laptop. To talk to Jarvis with the app closed, run <code className="text-accent">python jarvis-helper.py --listen on</code>.
        </div>
      </div>

      {Array.isArray(devices) &&
        devices.map((d) => {
          const on = online(d, now);
          return (
            <div key={d.id} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm">
                  <span className={cx("h-2 w-2 rounded-full", on ? "bg-emerald-400" : "bg-slate-500")} />
                  {d.name}
                  {d.info?.os && <span className="truncate text-xs text-muted">· {d.info.os}</span>}
                  {d.info?.full_control && <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-300">full control</span>}
                  {on && d.info?.listening && <span className="rounded bg-emerald-500/15 px-1.5 text-[10px] text-emerald-300">🎤 hears &ldquo;Hey Jarvis&rdquo;</span>}
                </div>
                <div className="text-xs text-muted">{on ? "Online, ready for commands" : d.last_seen ? "Offline: start Jarvis Helper" : "Waiting for the helper to connect…"}</div>
                {on && d.info?.listen_error && <div className="text-xs text-amber-300">Listening problem: {d.info.listen_error}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {d.announce !== undefined && (
                  <button
                    role="switch"
                    aria-checked={d.announce}
                    onClick={() => toggleAnnounce(d)}
                    title="Speak briefings and nudges out loud on this laptop, even when Jarvis is closed"
                    className={cx(
                      "rounded-full px-2.5 py-1 text-xs transition",
                      d.announce ? "bg-accent/15 text-accent" : "border border-line text-muted",
                    )}
                  >
                    {d.announce ? "🔊 Speaks aloud" : "🔇 Silent"}
                  </button>
                )}
                <Button variant="ghost" onClick={() => remove(d)}>
                  Remove
                </Button>
              </div>
            </div>
          );
        })}

      {code ? (
        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm">
          <p className="font-medium">Set up the helper on your laptop (one time):</p>
          <ol className="list-decimal space-y-1 pl-5 text-slate-300">
            <li>
              Install Python 3 from <a className="text-accent underline" href="https://www.python.org/downloads/" target="_blank" rel="noreferrer">python.org</a> (tick &ldquo;Add python.exe to PATH&rdquo;).
            </li>
            <li>
              <a className="text-accent underline" href="/jarvis-helper.py" download>
                Download jarvis-helper.py
              </a>{" "}
              and move it somewhere permanent, e.g. Documents.
            </li>
            <li>
              Open Terminal in that folder and run <code className="text-accent">python jarvis-helper.py</code>
            </li>
            <li>Paste this pairing code when it asks:</li>
          </ol>
          <div className="flex gap-2">
            <input readOnly value={code} className="min-w-0 flex-1 rounded-lg border border-line bg-ink px-2 py-1.5 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <Button
              onClick={() => {
                navigator.clipboard.writeText(code);
                setMsg("Copied ✓");
              }}
            >
              Copy
            </Button>
          </div>
          <p className="text-xs text-muted">
            Keep this code private: it lets anyone control this laptop through your Jarvis. To start the helper automatically with
            Windows, run <code className="text-accent">python jarvis-helper.py --startup</code> once.
          </p>
          <Button variant="ghost" onClick={() => setCode(null)}>
            Done
          </Button>
        </div>
      ) : (
        <Button disabled={busy} onClick={pairLaptop}>
          {Array.isArray(devices) && devices.length ? "Pair another laptop" : "Pair this laptop"}
        </Button>
      )}
      {msg && <p className="text-xs text-accent">{msg}</p>}
    </Card>
  );
}
