# Jarvis

Your own personal AI assistant: friendly chat that remembers you, tasks with deadlines, and reminders that buzz your phone and laptop. Installable as an app on Android, iPhone and desktop. Runs entirely on free tiers.

**👉 Setup guide: [docs/SETUP.md](docs/SETUP.md)**

## What it does (v1)

- **Chat with Jarvis**: warm, personal, short replies. Understands plain language like "remind me to call mom at 7" or "plan my day".
- **Memory**: Jarvis quietly saves lasting facts about you (goals, routines, preferences) and uses them in every chat. You can view, add and delete them under **Me**.
- **Tasks**: deadlines, priorities, notes. Grouped into Overdue / Today / Upcoming / Anytime. Jarvis can add, update, complete and delete them from chat.
- **Reminders**: push notifications to every device you enable, even when the app is closed.
- **Installable PWA**: one codebase for phone and laptop.

## New in v3
- **Heads-up nudges** before deadlines and calendar events, spoken aloud when voice is on.
- **Hands-free mode:** say "Jarvis, …" and keep talking.
- **Live info:** web search (Groq Compound, free) and weather (Open-Meteo, free).
- **Laptop control** through a small, safe helper app (`public/jarvis-helper.py`).

Setup: see [docs/V3-SETUP.md](docs/V3-SETUP.md).

## New in v2

- **Morning briefing**: a daily push at your chosen time with today's events, overdue items, top tasks, and important unread email. It also lands in Chat so you can reply to it.
- **Voice**: tap the mic to talk, and turn on spoken replies. Uses the browser's free built-in speech engine.
- **Google Calendar + Gmail**: Jarvis sees your schedule, adds and removes events, and searches and reads your email (read-only). Setup: [docs/V2-SETUP.md](docs/V2-SETUP.md).

## Free stack

| Part | Service |
|---|---|
| App + API | Next.js 16 on **Vercel** Hobby |
| Database + login | **Supabase** Free (Postgres with Row Level Security) |
| AI brain | **Google Gemini** free tier (3.8 Flash → 3.5 Flash-Lite), **Groq** free tier as backup (GPT-OSS 120B, Llama 3.3 70B) |
| Notifications | Standard **Web Push** (VAPID), no paid service |
| Scheduler | **Supabase pg_cron + pg_net** calls `/api/cron/reminders` every minute |

## How it fits together

```
Phone / laptop (installed PWA)
   │  sign in, tasks, reminders, memories ──► Supabase (RLS: you only see your rows)
   │  chat ──► /api/chat ──► Gemini (or Groq) with tools:
   │                          create/update/delete task, create/delete reminder,
   │                          save/forget memory, list tasks
   ▲
   └── push notification ◄── /api/cron/reminders ◄── Supabase pg_cron (every minute)
```

## Project layout

```
src/app/api/chat              AI chat endpoint (builds context, runs the tool loop)
src/app/api/cron/reminders    Sends due reminders (called by Supabase cron)
src/app/api/push/*            Save device subscription, send test notification
src/lib/server/ai.ts          Model providers + automatic fallback (Gemini, Groq)
src/lib/server/tools.ts       What Jarvis can do (tools the AI calls)
src/components/               UI: Chat, Tasks, Reminders, Me (settings)
public/sw.js                  Service worker (push notifications, install)
supabase/schema.sql           Tables + security policies
supabase/cron.sql             Every-minute reminder scheduler
```

## Change the AI model

Set `AI_MODELS` (comma separated, tried in order), e.g.

```
AI_MODELS=gemini:gemini-3.8-flash,gemini:gemini-3.5-flash-lite,groq:openai/gpt-oss-120b
```

Adding another OpenAI-compatible provider is a small change in `src/lib/server/ai.ts`.

## Coming next

Ideas: weekly review, habit tracking, smarter nudges for overdue tasks.
