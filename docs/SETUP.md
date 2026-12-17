# Set up Jarvis (100% free) — step by step

Total time: about 30–40 minutes. You need a Google account and your GitHub account. No credit card anywhere.

You'll create 4 free things:

| What | Why | Free tier |
|---|---|---|
| **Supabase** | Database + login | 500 MB database, plenty for one person |
| **Google AI Studio** | Gemini API key, Jarvis's brain | Free daily quota on Flash models |
| **Groq** (optional) | Backup brain when Gemini's quota runs out | Free, no card |
| **Vercel** | Hosts the app on the internet | Hobby plan |

Keep a notes file open: you'll copy ~10 values into it as you go.

---

## Step 1 — Supabase (database + login)

1. Go to **https://supabase.com** → **Start your project** → sign in with GitHub.
2. **New project**. Name: `jarvis`. Set a database password (save it). Region: the one closest to you (e.g. Mumbai). Plan: **Free**. Click **Create**. Wait ~2 minutes.
3. Left sidebar → **SQL Editor** → **New query**. Open [`supabase/schema.sql`](../supabase/schema.sql) from this repo, copy everything, paste it, click **Run**. You should see "Success".
4. Left sidebar → **Project Settings** → **API Keys** (sometimes under **Data API**). Copy into your notes:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon / publishable** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role / secret** key → `SUPABASE_SERVICE_ROLE_KEY` (**secret**, never share or commit it)
5. Left sidebar → **Authentication** → **Sign In / Providers** → **Email**: make sure Email is enabled. To skip the confirmation email, turn **Confirm email** off (fine for a personal app). Save.

We'll come back to Supabase twice: to schedule reminders (Step 6) and to lock sign-ups (Step 8).

## Step 2 — Gemini API key (the brain)

1. Go to **https://aistudio.google.com/apikey**, sign in with Google.
2. **Create API key** → pick or create a project → copy it → `GEMINI_API_KEY`.

Don't turn on billing: then Google can never charge you, and you stay on the free tier. Your current limits are shown at https://aistudio.google.com/rate-limit.

## Step 3 — Groq API key (optional backup brain)

1. Go to **https://console.groq.com** → sign in → **API Keys** → **Create API Key** → copy → `GROQ_API_KEY`.

Jarvis tries Gemini 3.8 Flash first, then Gemini 3.5 Flash-Lite, then Groq's GPT-OSS 120B and Llama 3.3 70B. If one hits its free limit, the next one answers.

## Step 4 — Push notification keys + cron secret

On your laptop (needs Node.js 20+), in any folder, run:

```bash
npx web-push generate-vapid-keys
```

Copy the **Public Key** → `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and **Private Key** → `VAPID_PRIVATE_KEY`.
Set `VAPID_SUBJECT` to `mailto:` + your email, e.g. `mailto:you@gmail.com`.

Now make a random secret for the reminder job:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy it → `CRON_SECRET`.

Finally `ALLOWED_EMAILS` = the email you'll sign in with (so only you can use your AI quota).

## Step 5 — Deploy on Vercel

1. Merge the Jarvis pull request on GitHub first (so `main` has the code).
2. Go to **https://vercel.com** → **Sign up** → **Continue with GitHub** → choose the **Hobby** (free) plan.
3. **Add New… → Project** → import **mohandevs07/jarvis**. (If you don't see it, click "Adjust GitHub App Permissions" and allow the repo.)
4. Before clicking Deploy, open **Environment Variables** and add every value from your notes:

   ```
   NEXT_PUBLIC_SUPABASE_URL
   NEXT_PUBLIC_SUPABASE_ANON_KEY
   SUPABASE_SERVICE_ROLE_KEY
   GEMINI_API_KEY
   GROQ_API_KEY            (optional)
   NEXT_PUBLIC_VAPID_PUBLIC_KEY
   VAPID_PRIVATE_KEY
   VAPID_SUBJECT
   CRON_SECRET
   ALLOWED_EMAILS
   ```

   Tip: you can paste the whole block of `KEY=value` lines into the first field and Vercel splits them.
5. Click **Deploy**. After ~1 minute you get a URL like `https://jarvis-xxxx.vercel.app`. Save it.

If you ever change an environment variable, go to **Deployments → ⋯ → Redeploy** so it takes effect.

## Step 6 — Turn on the reminder scheduler (in Supabase, free)

Vercel's free plan can only run scheduled jobs once a day, so Supabase's built-in scheduler pings Jarvis every minute instead.

1. Supabase → **SQL Editor** → **New query**.
2. Open [`supabase/cron.sql`](../supabase/cron.sql), copy it, and replace the two placeholders:
   - `https://YOUR-APP.vercel.app` → your Vercel URL (no slash at the end)
   - `PASTE-YOUR-CRON-SECRET-HERE` → your `CRON_SECRET`
3. Click **Run**.

Check it after a couple of minutes by running:

```sql
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
select status_code, content from net._http_response order by created desc limit 5;
```

`succeeded` and status code `200` mean it's working. `401` means the secret doesn't match the one in Vercel.

## Step 7 — Install on your phone and laptop

1. Open your Vercel URL → **Create your account** with the email you put in `ALLOWED_EMAILS`.
2. Go to **Me** → fill in your name and "about you" → **Save**. Jarvis reads this in every chat.
3. **Install the app**:
   - **Android (Chrome):** menu ⋮ → **Install app** / **Add to Home screen**.
   - **iPhone (Safari):** Share button → **Add to Home Screen**. Then open Jarvis **from the Home Screen icon** (iPhone only allows notifications for installed web apps, iOS 16.4+).
   - **Laptop (Chrome/Edge):** click the install icon at the right of the address bar.
4. In the installed app: **Me → Notifications → Turn on** → allow → **Send a test notification**. Do this on each device.
5. Say hi in **Chat**. Try: "Remind me to drink water in 2 minutes" and wait for the ping.

## Step 8 — Lock the door

Now that your account exists, stop anyone else from signing up:
Supabase → **Authentication** → **Sign In / Providers** → turn off **Allow new users to sign up** → Save.

(`ALLOWED_EMAILS` already blocks strangers from the AI and notifications; this also keeps them out of the database.)

---

## Run it on your laptop (optional, for development)

```bash
git clone https://github.com/mohandevs07/jarvis && cd jarvis
npm install
cp .env.example .env.local   # then fill in the values
npm run dev                  # open http://localhost:3000
```

Push notifications work on `localhost` in Chrome. Reminders only fire automatically on the deployed app (the scheduler calls your Vercel URL), but you can trigger it by hand:

```bash
curl -X POST http://localhost:3000/api/cron/reminders -H "Authorization: Bearer $CRON_SECRET"
```

## Troubleshooting

- **"All AI models failed"**: check `GEMINI_API_KEY` in Vercel and redeploy. If it says quota/429, you've used today's free quota: add `GROQ_API_KEY` as a backup.
- **A model name stopped working**: Google renames models over time. Set `AI_MODELS` in Vercel, e.g. `gemini:gemini-3.8-flash,groq:openai/gpt-oss-120b`, using names from https://ai.google.dev/gemini-api/docs/models.
- **No notifications**: on iPhone, open from the Home Screen icon. On Android, check the app's notification permission in system settings. Make sure Step 6 shows `200`.
- **Reminders arrive at the wrong time**: check **Me → Timezone**.
- **Supabase project paused**: free projects can pause after a long stretch with no activity. Open the Supabase dashboard and click **Restore**; nothing is lost.
