# Jarvis v2 setup: morning briefing, voice, Google Calendar + Gmail

About 20 minutes, all free. Do the steps **in this order**.

## 1. Update the database (1 min)

Supabase → **SQL Editor** → **New query** → paste all of [`supabase/v2.sql`](../supabase/v2.sql) → **Run**.

This adds the briefing settings and a private table for the Google sign-in token. The browser can never read that table, only the server can.

## 2. Create Google keys (about 15 min)

1. Go to **https://console.cloud.google.com** and sign in with the Gmail account Jarvis should read.
2. At the top, open the project picker → **New project** → name it `jarvis` → **Create** → make sure it's selected.
3. Turn on the two APIs. Open each link, check that project `jarvis` is selected, then click **Enable**:
   - https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
   - https://console.cloud.google.com/apis/library/gmail.googleapis.com
4. Open **https://console.cloud.google.com/auth/overview** → **Get started**:
   - App name: `Jarvis`. User support email: your Gmail.
   - Audience: **External**.
   - Contact email: your Gmail. Agree to the policy → **Create**.
5. Go to **Audience** (left menu) → **Test users** → **Add users** → type your Gmail → **Save**.
6. Go to **Clients** (left menu) → **Create client**:
   - Application type: **Web application**. Name: `Jarvis web`.
   - Under **Authorized redirect URIs** click **Add URI** and paste exactly:
     `https://jarvis-lake-zeta.vercel.app/api/google/callback`
   - Click **Create**. Copy the **Client ID** and **Client secret**. Keep the secret private.

## 3. Add the keys to Vercel (2 min)

Vercel → your **jarvis** project → **Settings** → **Environment Variables** → add:

```
GOOGLE_CLIENT_ID=…your client id…
GOOGLE_CLIENT_SECRET=…your client secret…
APP_URL=https://jarvis-lake-zeta.vercel.app
```

## 4. Merge the v2 pull request

Merge it on GitHub. Vercel deploys it in about a minute, with the new keys included.

## 5. Connect Google in Jarvis

1. Open Jarvis → **Me** → **Google** → **Connect**.
2. Google says **"Google hasn't verified this app"**. That's expected, because this is your own private app. Click **Continue**.
3. Tick **both** boxes (Calendar and Gmail) → **Continue**.
4. You're back in Jarvis with "Google connected 🎉". Ask: *"What's on my calendar today?"* or *"Any important emails today?"*

### Good to know: weekly reconnect

While the Google app is in **Testing** mode, Google expires the sign-in after **7 days**. When Jarvis says Google access expired, go to Me → Google → **Disconnect** → **Connect** again (30 seconds).

To stop that (optional, may not be allowed for every account):
Google Auth Platform → **Branding** → set Application home page `https://jarvis-lake-zeta.vercel.app` and Privacy policy `https://jarvis-lake-zeta.vercel.app/privacy` → **Save**. Then **Audience** → **Publish app**. You'll still see the "unverified app" warning when connecting, which is fine for personal use.

## 6. Morning briefing

**Me → Daily briefing**: it's on by default at **8:00 AM** your time. Change the time there, and tap **Send me a briefing now** to try it. The briefing arrives as a notification and also appears in Chat, so you can reply to it.

## 7. Voice

- 🎤 **Talk:** in Chat, when the message box is empty, the send button turns into a **mic**. Tap it, speak, and Jarvis replies out loud.
- 🔊 **Hear replies:** tap the speaker icon at the top of Chat to have every reply read aloud.
- The first time, allow microphone access. Voice input works best in **Chrome** (laptop and Android).
