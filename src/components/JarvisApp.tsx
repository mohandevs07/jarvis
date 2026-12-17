"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { registerServiceWorker } from "@/lib/push-client";
import AuthScreen from "./AuthScreen";
import Chat from "./Chat";
import Tasks from "./Tasks";
import Reminders from "./Reminders";
import Settings from "./Settings";
import { cx, Orb } from "./ui";

export type Tab = "chat" | "tasks" | "reminders" | "me";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "chat", label: "Chat", icon: "M4 5h16v11H8l-4 4V5z" },
  { id: "tasks", label: "Tasks", icon: "M9 11l3 3 8-8M4 6h2M4 12h2M4 18h16" },
  { id: "reminders", label: "Reminders", icon: "M12 22a2 2 0 002-2h-4a2 2 0 002 2zM18 16V11a6 6 0 10-12 0v5l-2 2h16l-2-2z" },
  { id: "me", label: "Me", icon: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0" },
];

export default function JarvisApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // Only rendered after the session loads (client-side), so reading the URL here is safe.
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "chat";
    const t = new URLSearchParams(window.location.search).get("tab");
    return TABS.some((x) => x.id === t) ? (t as Tab) : "chat";
  });
  // Bumped whenever chat changes tasks/reminders, so those tabs reload.
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    registerServiceWorker().catch(() => {});

    const sb = supabase();
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Keep the profile's timezone in sync with this device so reminders land at the right local time.
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    supabase()
      .from("profiles")
      .select("timezone")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) supabase().from("profiles").insert({ id: userId, timezone: tz }).then(() => {});
        else if (data.timezone === "UTC" && tz !== "UTC")
          supabase().from("profiles").update({ timezone: tz }).eq("id", userId).then(() => {});
      });
  }, [userId]);

  const go = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", t === "chat" ? "/" : `/?tab=${t}`);
  };

  if (session === undefined) {
    return (
      <div className="flex h-full items-center justify-center">
        <Orb size={48} pulse />
      </div>
    );
  }
  if (!session) return <AuthScreen />;

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <nav className="hidden w-56 shrink-0 flex-col border-r border-line bg-panel/50 p-3 md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-2 pt-2">
          <Orb size={30} />
          <span className="text-lg font-semibold tracking-tight">Jarvis</span>
        </div>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            className={cx(
              "mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
              tab === t.id ? "bg-accent/15 text-accent" : "text-slate-300 hover:bg-panel-2",
            )}
          >
            <NavIcon d={t.icon} />
            {t.label}
          </button>
        ))}
      </nav>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          {tab === "chat" && <Chat onDataChanged={() => setDataVersion((v) => v + 1)} />}
          {tab === "tasks" && <Tasks key={dataVersion} />}
          {tab === "reminders" && <Reminders key={dataVersion} />}
          {tab === "me" && <Settings session={session} />}
        </div>

        {/* Mobile bottom bar */}
        <nav className="pb-safe grid grid-cols-4 border-t border-line bg-panel/95 backdrop-blur md:hidden">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => go(t.id)}
              className={cx("flex flex-col items-center gap-1 pt-2 text-[11px]", tab === t.id ? "text-accent" : "text-muted")}
            >
              <NavIcon d={t.icon} />
              {t.label}
            </button>
          ))}
        </nav>
      </main>
    </div>
  );
}

function NavIcon({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
