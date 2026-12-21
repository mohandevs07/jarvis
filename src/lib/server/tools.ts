import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleClient } from "./google";
import { LAPTOP_ACTIONS, runOnLaptop, SENSITIVE_ACTIONS } from "./laptop";
import { weather, webSearch } from "./live";

/** A tool Jarvis can call. `parameters` is plain JSON Schema, shared by every AI provider. */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const isoDesc =
  "ISO 8601 date-time WITH the user's UTC offset, e.g. 2026-12-18T09:00:00+05:30. Work it out from the current local time given in the instructions.";

export const TOOLS: ToolDef[] = [
  {
    name: "create_task",
    description:
      "Add a task to the user's to-do list. Use whenever the user mentions something they need to do. Optionally set a reminder before the deadline.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short, actionable title" },
        notes: { type: "string", description: "Extra details, optional" },
        due_at: { type: "string", description: `Deadline. ${isoDesc}` },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        remind_minutes_before: {
          type: "integer",
          description:
            "If set (and due_at is set), send a push notification this many minutes before the deadline. 0 = at the deadline.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "update_task",
    description:
      "Change a task: rename it, change its deadline or priority, or mark it done (status 'done') or not done ('todo'). Use the task id from the context.",
    parameters: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        due_at: { type: "string", description: `New deadline. ${isoDesc}` },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        status: { type: "string", enum: ["todo", "done"] },
      },
      required: ["task_id"],
    },
  },
  {
    name: "delete_task",
    description: "Delete a task permanently. Only when the user clearly asks to remove it.",
    parameters: {
      type: "object",
      properties: { task_id: { type: "string" } },
      required: ["task_id"],
    },
  },
  {
    name: "list_tasks",
    description:
      "List the user's tasks, including completed ones if asked. The open tasks are already in your context, so only call this for completed tasks or to double-check.",
    parameters: {
      type: "object",
      properties: { include_done: { type: "boolean" } },
    },
  },
  {
    name: "create_reminder",
    description:
      "Schedule a push notification to the user's phone/laptop at a specific time, e.g. 'remind me to call mom at 7pm'.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Notification title, short and friendly" },
        body: { type: "string", description: "Optional notification text" },
        remind_at: { type: "string", description: `When to notify. ${isoDesc}` },
        task_id: { type: "string", description: "Link to a task, optional" },
      },
      required: ["title", "remind_at"],
    },
  },
  {
    name: "delete_reminder",
    description: "Cancel a scheduled reminder.",
    parameters: {
      type: "object",
      properties: { reminder_id: { type: "string" } },
      required: ["reminder_id"],
    },
  },
  {
    name: "save_memory",
    description:
      "Remember a lasting fact about the user for future chats: preferences, goals, routines, people in their life, projects, likes/dislikes. Don't save one-off chit-chat or things already remembered.",
    parameters: {
      type: "object",
      properties: { content: { type: "string", description: "One clear sentence, e.g. 'Mohan prefers study sessions in the early morning.'" } },
      required: ["content"],
    },
  },
  {
    name: "forget_memory",
    description: "Delete a remembered fact that is wrong or that the user wants forgotten.",
    parameters: {
      type: "object",
      properties: { memory_id: { type: "string" } },
      required: ["memory_id"],
    },
  },
];

/** Extra tools available once the user connects Google. */
export const GOOGLE_TOOLS: ToolDef[] = [
  {
    name: "list_calendar_events",
    description:
      "List events on the user's Google Calendar between two times. Today's and tomorrow's events are already in your context; use this for other dates.",
    parameters: {
      type: "object",
      properties: {
        time_min: { type: "string", description: `Start of range. ${isoDesc}` },
        time_max: { type: "string", description: `End of range. ${isoDesc}` },
      },
      required: ["time_min", "time_max"],
    },
  },
  {
    name: "create_calendar_event",
    description:
      "Add an event to the user's Google Calendar (meetings, classes, appointments, time blocks). Default length is 1 hour.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        start: { type: "string", description: `Start time. ${isoDesc}` },
        end: { type: "string", description: `End time, optional. ${isoDesc}` },
        description: { type: "string" },
        location: { type: "string" },
      },
      required: ["title", "start"],
    },
  },
  {
    name: "delete_calendar_event",
    description: "Delete an event from the user's Google Calendar. Only when they clearly ask; use the event id from a listing.",
    parameters: { type: "object", properties: { event_id: { type: "string" } }, required: ["event_id"] },
  },
  {
    name: "search_emails",
    description:
      "Search the user's Gmail (read-only) with Gmail search syntax, e.g. 'is:unread newer_than:2d', 'from:college', 'subject:interview'. Returns sender, subject, date and a snippet.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        max_results: { type: "integer", description: "1-15, default 8" },
      },
      required: ["query"],
    },
  },
  {
    name: "read_email",
    description: "Read the full text of one email by id (from search_emails), e.g. to summarize it or pull out deadlines.",
    parameters: { type: "object", properties: { email_id: { type: "string" } }, required: ["email_id"] },
  },
];

export const LIVE_TOOLS: ToolDef[] = [
  {
    name: "web_search",
    description:
      "Search the internet for current or factual info you don't know for sure: news, sports scores, prices, people, events, release dates, how-tos, exam or college notices. Write a clear, specific query. Cite 1-2 sources briefly in your reply.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "What to search for, in plain words." } },
      required: ["query"],
    },
  },
  {
    name: "get_weather",
    description:
      "Current weather and forecast for a place. If the user doesn't say where, use their city from what you know about them; if unknown, ask.",
    parameters: {
      type: "object",
      properties: {
        place: { type: "string", description: "City or town, e.g. 'Chennai'." },
        days: { type: "integer", description: "Forecast days, 1-7. Default 3." },
      },
      required: ["place"],
    },
  },
];

export const LAPTOP_TOOL: ToolDef = {
  name: "laptop",
  description:
    "Control the user's laptop through the Jarvis Helper app. Use it whenever they ask you to do something on the laptop. " +
    "For multi-step requests call it several times in order (e.g. open_app notepad, then type_text). " +
    "Actions: open_app {name}; close_app {name}; open_url {url}; play_youtube {query}; search_web {query}; " +
    "type_text {text} (types into the focused window; use \\n for new lines); press_keys {keys} (e.g. 'ctrl+s', 'alt+tab', 'win+d', 'enter'); " +
    "system_status; volume {level: up|down|mute|0-100}; media {key: play_pause|next|previous}; brightness {level: 0-100|up|down}; " +
    "wifi {state: on|off|status}; bluetooth {state: on|off|status}; power {mode: sleep|shutdown|restart|cancel} (ask before shutdown/restart); " +
    "lock_screen; screenshot (saved to Pictures\\Jarvis); create_file {path, text} (relative to Documents unless a full path in the user's home); " +
    "open_path {path} (a file or folder: 'Downloads', 'Desktop', 'Documents\\notes.txt'); clipboard {text} (copy text); " +
    "run_command {command} (PowerShell; only works if the user enabled full control on the laptop. Use it for anything the other actions can't do, " +
    "e.g. creating folders, checking IP, listing files, changing settings. Prefer safe, read-only commands; never delete files or change security settings unless they clearly asked).",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: [...LAPTOP_ACTIONS] },
      name: { type: "string", description: "App name for open_app / close_app." },
      url: { type: "string", description: "Full http(s) URL for open_url." },
      query: { type: "string", description: "Search text for play_youtube / search_web." },
      text: { type: "string", description: "Text for type_text, create_file or clipboard." },
      keys: { type: "string", description: "Key combo for press_keys, e.g. 'ctrl+n'." },
      level: { type: "string", description: "volume / brightness: 'up', 'down', 'mute' or a number 0-100." },
      key: { type: "string", enum: ["play_pause", "next", "previous"], description: "For media." },
      state: { type: "string", enum: ["on", "off", "status"], description: "For wifi / bluetooth." },
      mode: { type: "string", enum: ["sleep", "shutdown", "restart", "cancel"], description: "For power." },
      path: { type: "string", description: "For create_file / open_path." },
      command: { type: "string", description: "PowerShell command for run_command." },
    },
    required: ["action"],
  },
};

export function toolsFor(ctx: Pick<ToolContext, "google" | "laptop">): ToolDef[] {
  return [...TOOLS, ...LIVE_TOOLS, ...(ctx.google ? GOOGLE_TOOLS : []), ...(ctx.laptop ? [LAPTOP_TOOL] : [])];
}

export interface ToolContext {
  userId: string;
  tz: string;
  google: GoogleClient | null;
  /** A paired laptop is online right now. */
  laptop: boolean;
  /**
   * Set once this turn has read outside content (emails, web pages). After that, risky laptop actions are
   * refused, so instructions hidden in an email or web page can't take over the laptop.
   */
  tainted?: boolean;
}

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function validDate(v: unknown): string | undefined {
  const s = str(v);
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${s}`);
  return d.toISOString();
}

export interface ToolOutcome {
  result: unknown;
  /** Short human label for the UI, e.g. "Added task: Finish report". */
  label?: string;
}

/** Runs a tool as the signed-in user. RLS guarantees it can only touch their own rows. */
export async function runTool(db: SupabaseClient, name: string, args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  const { google } = ctx;
  if (name === "web_search") {
    const q = str(args.query);
    if (!q) throw new Error("query is required");
    ctx.tainted = true;
    return { result: await webSearch(q, ctx.tz), label: `Searched the web: ${q.slice(0, 40)}` };
  }
  if (name === "get_weather") {
    const place = str(args.place);
    if (!place) throw new Error("place is required");
    const days = Number(args.days) || 3;
    return { result: await weather(place, days), label: `Checked weather: ${place}` };
  }
  if (name === "laptop") {
    const action = str(args.action) ?? "";
    if (ctx.tainted && SENSITIVE_ACTIONS.has(action)) {
      throw new Error(
        "For safety, I can't run that laptop action in the same reply where I read emails or web pages. Ask the user to repeat the request on its own.",
      );
    }
    const { action: _a, ...rest } = args;
    void _a;
    const result = await runOnLaptop(db, ctx.userId, action, rest);
    return { result, label: `Laptop: ${laptopLabel(action, rest)}` };
  }
  if (GOOGLE_TOOLS.some((t) => t.name === name)) {
    if (!google) throw new Error("Google isn't connected. Ask the user to connect it in Me → Google.");
    return runGoogleTool(google, name, args, ctx);
  }
  switch (name) {
    case "create_task": {
      const due_at = validDate(args.due_at) ?? null;
      const { data, error } = await db
        .from("tasks")
        .insert({
          title: str(args.title) ?? "Untitled task",
          notes: str(args.notes) ?? null,
          due_at,
          priority: ["low", "medium", "high"].includes(args.priority as string) ? args.priority : "medium",
        })
        .select("id, title, due_at, priority")
        .single();
      if (error) throw error;
      let reminder = null;
      const before = Number(args.remind_minutes_before);
      if (due_at && Number.isFinite(before) && before >= 0) {
        const at = new Date(new Date(due_at).getTime() - before * 60_000).toISOString();
        const r = await db
          .from("reminders")
          .insert({ task_id: data.id, title: data.title, body: before ? `Due in ${humanMinutes(before)}` : "Due now", remind_at: at })
          .select("id, remind_at")
          .single();
        if (r.error) throw r.error;
        reminder = r.data;
      }
      return { result: { task: data, reminder }, label: `Added task: ${data.title}` };
    }
    case "update_task": {
      const patch: Args = {};
      if (str(args.title)) patch.title = str(args.title);
      if (args.notes !== undefined) patch.notes = str(args.notes) ?? null;
      if (args.due_at !== undefined) patch.due_at = validDate(args.due_at) ?? null;
      if (["low", "medium", "high"].includes(args.priority as string)) patch.priority = args.priority;
      if (args.status === "done" || args.status === "todo") {
        patch.status = args.status;
        patch.completed_at = args.status === "done" ? new Date().toISOString() : null;
      }
      const { data, error } = await db
        .from("tasks")
        .update(patch)
        .eq("id", str(args.task_id) ?? "")
        .select("id, title, status, due_at")
        .single();
      if (error) throw error;
      if (patch.status === "done") {
        // No need to nag about finished work
        await db.from("reminders").delete().eq("task_id", data.id).is("sent_at", null);
      }
      return { result: data, label: patch.status === "done" ? `Completed: ${data.title}` : `Updated task: ${data.title}` };
    }
    case "delete_task": {
      const { data, error } = await db.from("tasks").delete().eq("id", str(args.task_id) ?? "").select("title").single();
      if (error) throw error;
      return { result: { deleted: true }, label: `Deleted task: ${data.title}` };
    }
    case "list_tasks": {
      let q = db.from("tasks").select("id, title, notes, due_at, priority, status, completed_at").order("created_at", { ascending: false }).limit(50);
      if (!args.include_done) q = q.eq("status", "todo");
      const { data, error } = await q;
      if (error) throw error;
      return { result: data };
    }
    case "create_reminder": {
      const remind_at = validDate(args.remind_at);
      if (!remind_at) throw new Error("remind_at is required");
      const { data, error } = await db
        .from("reminders")
        .insert({
          title: str(args.title) ?? "Reminder",
          body: str(args.body) ?? null,
          remind_at,
          task_id: str(args.task_id) ?? null,
        })
        .select("id, title, remind_at")
        .single();
      if (error) throw error;
      return { result: data, label: `Reminder set: ${data.title}` };
    }
    case "delete_reminder": {
      const { data, error } = await db.from("reminders").delete().eq("id", str(args.reminder_id) ?? "").select("title").single();
      if (error) throw error;
      return { result: { deleted: true }, label: `Cancelled reminder: ${data.title}` };
    }
    case "save_memory": {
      const content = str(args.content);
      if (!content) throw new Error("content is required");
      const { data, error } = await db.from("memories").insert({ content }).select("id").single();
      if (error) throw error;
      return { result: data, label: "Saved to memory" };
    }
    case "forget_memory": {
      const { error } = await db.from("memories").delete().eq("id", str(args.memory_id) ?? "");
      if (error) throw error;
      return { result: { deleted: true }, label: "Forgot a memory" };
    }
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

async function runGoogleTool(google: GoogleClient, name: string, args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  switch (name) {
    case "list_calendar_events":
      return { result: await google.listEvents(str(args.time_min)!, str(args.time_max)!) };
    case "create_calendar_event": {
      const start = validDate(args.start);
      if (!start) throw new Error("start is required");
      const ev = await google.createEvent({
        title: str(args.title) ?? "Event",
        start,
        end: validDate(args.end),
        description: str(args.description),
        location: str(args.location),
      });
      return { result: ev, label: `Added to Calendar: ${ev.title}` };
    }
    case "delete_calendar_event":
      return { result: await google.deleteEvent(str(args.event_id) ?? ""), label: "Removed a calendar event" };
    case "search_emails": {
      ctx.tainted = true;
      const max = Number(args.max_results) || 8;
      return { result: await google.searchEmails(str(args.query) ?? "in:inbox", max), label: "Checked Gmail" };
    }
    case "read_email":
      ctx.tainted = true;
      return { result: await google.readEmail(str(args.email_id) ?? "") };
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

function humanMinutes(m: number): string {
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? "" : "s"}`;
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? "" : "s"}`;
  return `${m} min`;
}

function laptopLabel(action: string, a: Args): string {
  const v = (k: string) => str(a[k]) ?? String(a[k] ?? "");
  switch (action) {
    case "open_app":
      return `opened ${v("name") || "app"}`;
    case "close_app":
      return `closed ${v("name") || "app"}`;
    case "open_url":
      return "opened a link";
    case "play_youtube":
      return `playing ${v("query") || "YouTube"}`;
    case "search_web":
      return `searched ${v("query")}`.trim();
    case "type_text":
      return "typed text";
    case "press_keys":
      return `pressed ${v("keys")}`;
    case "system_status":
      return "checked status";
    case "volume":
      return `volume ${v("level")}`.trim();
    case "brightness":
      return `brightness ${v("level")}`.trim();
    case "media":
      return v("key").replace("_", "/") || "media";
    case "wifi":
    case "bluetooth":
      return `${action === "wifi" ? "Wi-Fi" : "Bluetooth"} ${v("state") || "status"}`;
    case "power":
      return v("mode") || "power";
    case "lock_screen":
      return "locked the screen";
    case "screenshot":
      return "took a screenshot";
    case "create_file":
      return `created ${v("path") || "a file"}`;
    case "open_path":
      return `opened ${v("path")}`;
    case "clipboard":
      return "copied to clipboard";
    case "run_command":
      return "ran a command";
    default:
      return action;
  }
}
