"use client";

import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import type { Memory, Profile } from "@/lib/types";
import BriefingCard from "./BriefingCard";
import GoogleCard from "./GoogleCard";
import VoiceCard from "./VoiceCard";
import LaptopCard from "./LaptopCard";
import NotificationToggle from "./NotificationToggle";
import { Button, Card, Input, PageHeader, SectionTitle, Select, Textarea } from "./ui";

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}

export default function Settings({ session }: { session: Session }) {
  const userId = session.user.id;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [newMemory, setNewMemory] = useState("");
  const [saved, setSaved] = useState(false);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  const zones = useMemo(() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return ["UTC"];
    }
  }, []);

  useEffect(() => {
    const sb = supabase();
    sb.from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data }) =>
        setProfile(
          (data as Profile) ?? { id: userId, display_name: "", about: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        ),
      );
    loadMemories();

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstall(e as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, [userId]);

  async function loadMemories() {
    const { data } = await supabase().from("memories").select("id, content, created_at").order("created_at", { ascending: false });
    setMemories((data ?? []) as Memory[]);
  }

  async function saveProfile() {
    if (!profile) return;
    const { error } = await supabase().from("profiles").upsert({
      id: userId,
      display_name: profile.display_name?.trim() || null,
      about: profile.about?.trim() || null,
      timezone: profile.timezone,
    });
    if (error) return alert(error.message);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function addMemory() {
    if (!newMemory.trim()) return;
    await supabase().from("memories").insert({ content: newMemory.trim() });
    setNewMemory("");
    loadMemories();
  }

  async function forget(id: string) {
    await supabase().from("memories").delete().eq("id", id);
    loadMemories();
  }

  async function clearChat() {
    if (!confirm("Clear the whole chat history? Jarvis keeps your memories, tasks and reminders.")) return;
    await supabase().from("messages").delete().eq("user_id", userId);
    alert("Chat cleared.");
  }

  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <PageHeader title="Me" subtitle={session.user.email ?? undefined} />
      <div className="mx-auto max-w-3xl px-4 pb-10 pt-2">
        <SectionTitle>About you</SectionTitle>
        <Card className="space-y-3">
          {profile ? (
            <>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">What should Jarvis call you?</span>
                <Input value={profile.display_name ?? ""} onChange={(e) => setProfile({ ...profile, display_name: e.target.value })} placeholder="Mohan" />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Tell Jarvis about yourself: work, goals, routine, how you like to be talked to</span>
                <Textarea
                  rows={5}
                  value={profile.about ?? ""}
                  onChange={(e) => setProfile({ ...profile, about: e.target.value })}
                  placeholder="I'm a student / developer… I want to get better at… I'm most productive in the morning… Keep it casual and motivate me."
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-muted">Timezone</span>
                <Select value={profile.timezone} onChange={(e) => setProfile({ ...profile, timezone: e.target.value })}>
                  {(zones.includes(profile.timezone) ? zones : [profile.timezone, ...zones]).map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </Select>
              </label>
              <Button onClick={saveProfile} className="w-full">
                {saved ? "Saved ✓" : "Save"}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted">Loading…</p>
          )}
        </Card>

        <SectionTitle>Notifications</SectionTitle>
        <NotificationToggle />

        <SectionTitle>Daily briefing</SectionTitle>
        {profile && <BriefingCard profile={profile} onChange={setProfile} />}

        <SectionTitle>Laptop</SectionTitle>
        <LaptopCard />

        <SectionTitle>Voice</SectionTitle>
        <VoiceCard />

        <SectionTitle>Google</SectionTitle>
        <GoogleCard />

        <SectionTitle>What Jarvis remembers · {memories.length}</SectionTitle>
        <Card className="space-y-2">
          <div className="flex gap-2">
            <Input placeholder="Add something to remember…" value={newMemory} onChange={(e) => setNewMemory(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addMemory()} />
            <Button variant="ghost" onClick={addMemory} disabled={!newMemory.trim()}>
              Add
            </Button>
          </div>
          {memories.length === 0 && <p className="text-sm text-muted">Nothing yet. Jarvis saves things as you chat.</p>}
          {memories.map((m) => (
            <div key={m.id} className="flex items-start justify-between gap-3 border-t border-line/60 pt-2 text-sm">
              <span>{m.content}</span>
              <button onClick={() => forget(m.id)} className="shrink-0 text-xs text-muted hover:text-red-300">
                Forget
              </button>
            </div>
          ))}
        </Card>

        <SectionTitle>App</SectionTitle>
        <Card className="space-y-2">
          {install ? (
            <Button className="w-full" onClick={() => install.prompt().then(() => setInstall(null))}>
              Install Jarvis on this device
            </Button>
          ) : (
            <p className="text-xs text-muted">
              Install: on Android/Chrome use the menu → &quot;Install app&quot;. On iPhone use Share → &quot;Add to Home Screen&quot;. On laptop, click the install icon in the address bar.
            </p>
          )}
          <Button variant="ghost" className="w-full" onClick={clearChat}>
            Clear chat history
          </Button>
          <Button variant="danger" className="w-full" onClick={() => supabase().auth.signOut()}>
            Sign out
          </Button>
        </Card>
      </div>
    </div>
  );
}
