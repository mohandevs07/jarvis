import "server-only";
import { randomBytes, createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Laptop control. Jarvis can't reach your laptop directly, so a small helper app
 * (public/jarvis-helper.py) runs there and asks Supabase every 2 seconds for new commands.
 * Jarvis queues a command and waits a few seconds for the result.
 * The helper only knows a fixed list of safe actions; it never runs arbitrary commands.
 */

export const LAPTOP_ACTIONS = [
  "open_app",
  "close_app",
  "open_url",
  "play_youtube",
  "search_web",
  "type_text",
  "press_keys",
  "system_status",
  "volume",
  "media",
  "brightness",
  "wifi",
  "bluetooth",
  "power",
  "lock_screen",
  "screenshot",
  "create_file",
  "open_path",
  "clipboard",
  "run_command",
] as const;

/** Actions that could cause harm if an email or web page tricked the AI into running them. */
export const SENSITIVE_ACTIONS = new Set<string>(["run_command", "create_file", "type_text", "press_keys", "power", "close_app"]);
export type LaptopAction = (typeof LAPTOP_ACTIONS)[number];

const ONLINE_MS = 20_000;
const WAIT_MS = 15_000;
const LONG_WAIT_MS = 40_000; // run_command / long typing

export interface Device {
  id: string;
  name: string;
  last_seen: string | null;
  info: { os?: string; apps?: string[]; full_control?: boolean; helper?: string } | null;
}

export const isOnline = (d: Pick<Device, "last_seen">, now = Date.now()) =>
  !!d.last_seen && now - new Date(d.last_seen).getTime() < ONLINE_MS;

/** The user's laptop that is online right now (most recently seen), if any. */
export async function onlineLaptop(db: SupabaseClient): Promise<Device | null> {
  const { data, error } = await db
    .from("devices")
    .select("id, name, last_seen, info")
    .order("last_seen", { ascending: false, nullsFirst: false })
    .limit(5);
  if (error) return null; // v3.sql not run yet
  return ((data ?? []) as Device[]).find((d) => isOnline(d)) ?? null;
}

export async function runOnLaptop(db: SupabaseClient, userId: string, action: string, args: Record<string, unknown>) {
  if (!LAPTOP_ACTIONS.includes(action as LaptopAction)) throw new Error(`Unknown laptop action: ${action}`);
  const device = await onlineLaptop(db);
  if (!device) {
    throw new Error(
      "The laptop helper isn't running. Ask the user to start it (double-click Jarvis Helper, or run python jarvis-helper.py).",
    );
  }
  const { data: cmd, error } = await db
    .from("device_commands")
    .insert({ user_id: userId, device_id: device.id, action, args })
    .select("id")
    .single();
  if (error) throw error;

  const long = action === "run_command" || (action === "type_text" && String(args.text ?? "").length > 300);
  const until = Date.now() + (long ? LONG_WAIT_MS : WAIT_MS);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    const { data } = await db.from("device_commands").select("status, result").eq("id", cmd.id).single();
    if (data?.status === "done") return { device: device.name, ...(data.result ?? {}) };
    if (data?.status === "failed") throw new Error(data.result?.error ?? "The laptop couldn't do that.");
  }
  throw new Error("The laptop didn't answer in time. It may be asleep or offline.");
}

/** Creates a new device and its secret pairing code. Only the code's hash is stored. */
export async function pairDevice(admin: SupabaseClient, userId: string, name: string) {
  const token = `jv_${randomBytes(32).toString("base64url")}`;
  const token_hash = createHash("sha256").update(token).digest("hex");
  const { data, error } = await admin
    .from("devices")
    .insert({ user_id: userId, name: name.slice(0, 40) || "Laptop", token_hash })
    .select("id, name")
    .single();
  if (error) throw error;
  // Everything the helper needs, in one code to paste. The URL and publishable key are public anyway.
  const code = Buffer.from(
    JSON.stringify({ u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, t: token }),
  ).toString("base64url");
  return { device: data, code };
}
