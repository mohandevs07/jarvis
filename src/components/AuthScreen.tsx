"use client";

import { useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { Button, Input, Orb } from "./ui";

export default function AuthScreen() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const sb = supabase();
    const { data, error } =
      mode === "in"
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) return setMsg({ kind: "error", text: error.message });
    if (mode === "up" && !data.session)
      setMsg({ kind: "info", text: "Check your email and tap the confirmation link, then sign in here." });
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <Orb size={64} pulse />
          <div>
            <h1 className="text-2xl font-semibold">Jarvis</h1>
            <p className="mt-1 text-sm text-muted">Your personal assistant. Sign in to continue.</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <Input type="email" required autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input
            type="password"
            required
            minLength={6}
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? "One sec…" : mode === "in" ? "Sign in" : "Create account"}
          </Button>
        </form>
        {msg && (
          <p className={`mt-3 text-center text-sm ${msg.kind === "error" ? "text-red-300" : "text-accent"}`}>{msg.text}</p>
        )}
        <button
          onClick={() => {
            setMode(mode === "in" ? "up" : "in");
            setMsg(null);
          }}
          className="mt-6 w-full text-center text-sm text-muted hover:text-slate-200"
        >
          {mode === "in" ? "First time? Create your account" : "Already have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}
