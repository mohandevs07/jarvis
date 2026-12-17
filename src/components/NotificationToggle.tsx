"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/supabase";
import { currentSubscription, disablePush, enablePush, needsIosInstall, pushSupported } from "@/lib/push-client";
import { Button, Card } from "./ui";

/** Shows whether this device gets notifications, with buttons to turn them on/off and test. */
export default function NotificationToggle({ compact }: { compact?: boolean }) {
  const [state, setState] = useState<"loading" | "unsupported" | "ios-install" | "off" | "on">(() =>
    needsIosInstall() ? "ios-install" : pushSupported() ? "loading" : "unsupported",
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!pushSupported() || needsIosInstall()) return;
    currentSubscription().then((s) => setState(s && Notification.permission === "granted" ? "on" : "off"));
  }, []);

  async function run(fn: () => Promise<unknown>, after?: typeof state, ok?: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      if (after) setState(after);
      if (ok) setMsg(ok);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading" || (compact && state === "on")) return null;

  return (
    <Card className={compact ? "border-accent/30 bg-accent/5" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">Notifications on this device</div>
          <div className="text-xs text-muted">
            {state === "on" && "On. Jarvis can ping you here."}
            {state === "off" && "Off. Turn on to get reminders."}
            {state === "unsupported" && "This browser can't receive push notifications."}
            {state === "ios-install" && "On iPhone: tap Share → Add to Home Screen, open Jarvis from there, then turn this on."}
          </div>
        </div>
        {state === "off" && (
          <Button disabled={busy} onClick={() => run(enablePush, "on", "Done! Try a test notification.")}>
            Turn on
          </Button>
        )}
        {state === "on" && !compact && (
          <Button variant="ghost" disabled={busy} onClick={() => run(disablePush, "off")}>
            Turn off
          </Button>
        )}
      </div>
      {state === "on" && !compact && (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const r = await api<{ devices: number; sent: number }>("/api/push/test", { method: "POST" });
              setMsg(`Sent to ${r.sent} of ${r.devices} device${r.devices === 1 ? "" : "s"}.`);
            })
          }
        >
          Send a test notification
        </Button>
      )}
      {msg && <p className="mt-2 text-xs text-accent">{msg}</p>}
    </Card>
  );
}
