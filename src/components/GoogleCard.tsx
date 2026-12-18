"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/supabase";
import { Button, Card } from "./ui";

interface Status {
  configured: boolean;
  connected: boolean;
  email?: string | null;
}

const RESULT_TEXT: Record<string, string> = {
  connected: "Google connected 🎉 Try asking Jarvis “what’s on my calendar today?”",
  cancelled: "Google connection was cancelled.",
  error: "Couldn't connect Google. Check the setup steps and try again.",
};

/** Connect / disconnect Google Calendar + Gmail. */
export default function GoogleCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const r = new URLSearchParams(window.location.search).get("google");
    return r ? (RESULT_TEXT[r] ?? null) : null;
  });

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("google")) {
      window.history.replaceState(null, "", "/?tab=me");
    }
    api<Status>("/api/google/status", { method: "POST" })
      .then(setStatus)
      .catch((err) => setMsg(err.message));
  }, []);

  async function connect() {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>("/api/google/connect", { method: "POST" });
      window.location.href = url;
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn't start Google sign-in");
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm("Disconnect Google? Jarvis will stop seeing your calendar and email.")) return;
    setBusy(true);
    await api("/api/google/status", { method: "DELETE" }).catch(() => {});
    setStatus((s) => (s ? { ...s, connected: false, email: null } : s));
    setBusy(false);
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">Google Calendar + Gmail</div>
          <div className="text-xs text-muted">
            {!status && "Checking…"}
            {status && !status.configured && "Not set up yet: add your Google keys in Vercel (see the setup guide)."}
            {status?.configured && !status.connected && "Let Jarvis see your schedule and read your email (it can't send or delete)."}
            {status?.connected && `Connected as ${status.email ?? "your Google account"}`}
          </div>
        </div>
        {status?.configured && !status.connected && (
          <Button disabled={busy} onClick={connect}>
            Connect
          </Button>
        )}
        {status?.connected && (
          <Button variant="ghost" disabled={busy} onClick={disconnect}>
            Disconnect
          </Button>
        )}
      </div>
      {msg && <p className="text-xs text-accent">{msg}</p>}
    </Card>
  );
}
