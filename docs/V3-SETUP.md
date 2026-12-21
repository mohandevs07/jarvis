# Jarvis v3 setup (about 10 minutes, all free)

v3 adds:
- **Heads-up nudges:** Jarvis pings you an hour before a task is due, when it's due, and 15 minutes before calendar events. If the app is open with voice on, it also says them out loud.
- **Hands-free:** tap the 🎧 headphones icon in Chat, then just say "Jarvis, …". After it answers you can keep talking for a few seconds without the wake word.
- **Live info:** web search (news, scores, prices, anything current) and weather.
- **Laptop control:** "open VS Code", "play lofi on YouTube", "volume 40", "pause the music", "how's my battery?", "lock my laptop".

## 1. Supabase (1 min)
Open `supabase/v3.sql` on GitHub, copy all of it, then in Supabase: **SQL Editor → New query → paste → Run**. It should say Success. It's safe to run twice.

## 2. Web search key
Web search uses **Groq Compound**, which has free web search. You already added `GROQ_API_KEY` in Vercel, so there's nothing to do.
(Gemini's Google Search isn't included in the free Gemini plan, so Jarvis uses Groq for search.)
Weather uses Open-Meteo, which is free and needs no key.

## 3. Merge the PR
Vercel updates Jarvis in about a minute. Refresh the app (Ctrl + R).

## 4. Laptop control (5 min, once per laptop)
1. Install Python 3 from https://www.python.org/downloads/ and tick **"Add python.exe to PATH"** in the installer.
2. In Jarvis: **Me → Laptop → Pair this laptop**. Download `jarvis-helper.py` from the link there and save it in Documents.
3. Open the Documents folder, right-click an empty spot → **Open in Terminal**, and run:
   ```
   python jarvis-helper.py
   ```
4. Paste the pairing code from Jarvis. You'll see "Paired!" and the laptop turns green in Me → Laptop.
5. Optional: run `python jarvis-helper.py --startup` once, so the helper starts by itself every time you sign in to Windows.

The helper only does a fixed list of things (apps, links, YouTube, volume, media keys, status, lock). It never runs other commands. To unpair, click **Remove** in Me → Laptop.

## 5. Hands-free tips
- Use Chrome or Edge, and keep the Jarvis window open (it can be behind other windows).
- Allow the microphone when asked.
- Wear earphones if you can, so Jarvis doesn't hear itself.

## 6. Laptop speaks briefings and nudges (v3.1)
The helper can read your morning briefing and nudges out loud, even when the Jarvis app is closed.
1. Run `supabase/v4.sql` in the Supabase SQL Editor.
2. Download the new `jarvis-helper.py` (Me → Laptop → Pair, or `/jarvis-helper.py` on your Jarvis site) and replace the old file.
3. Restart the helper in PowerShell, from the folder with the file:
   ```
   Stop-Process -Name pythonw -ErrorAction SilentlyContinue
   Start-Process pythonw jarvis-helper.py
   ```
4. Test the voice: `python jarvis-helper.py --say "Good morning, sir"`
   - See the voices on this laptop: `python jarvis-helper.py --voices`
   - Pick one: `python jarvis-helper.py --voice "Microsoft David Desktop"`
   - Speed from -10 to 10: `python jarvis-helper.py --rate 1`
   Then restart the helper (step 3).

Use the **🔊 Speaks aloud / 🔇 Silent** button in Me → Laptop to turn it on or off per laptop.
If the laptop was off, the briefing is still read when it turns on, as long as that's within 12 hours. Nudges older than 30 minutes are skipped.

## 7. More laptop control + self-updating helper (v3.2)
Download `jarvis-helper.py` one last time and restart it (step 3 above). From version 1.2 on, the helper **updates itself** from your Jarvis site within 6 hours of a new release, and right away when it starts.

New things you can ask:
- "open notepad and write a to z", "press ctrl+s", "close chrome"
- "turn off Wi-Fi", "turn on Bluetooth", "brightness 60"
- "take a screenshot", "open my Downloads folder", "create a file todo.txt with …", "copy this to my clipboard: …"
- "put the laptop to sleep", "shut down" (it asks first, gives a 30-second warning, and "cancel shutdown" stops it)

**Full control (optional):** lets Jarvis run any PowerShell command, for things the built-in actions can't do.
```
python jarvis-helper.py --full-control on     # or off
```
Safety: Jarvis refuses typing, commands, files, closing apps and power actions in any reply where it has just read an email or web page, so hidden instructions there can't take over your laptop. Files are only created or opened inside your user folder.

## 8. Talk to Jarvis with the app closed (helper 1.3)

The laptop helper can listen for "Jarvis" by itself, so you can talk to it with the Jarvis app and Chrome closed.

1. The helper updates itself to 1.3 within 6 hours. To get it now, restart it.
2. In PowerShell, in the folder with `jarvis-helper.py`, run this once:
   ```
   python jarvis-helper.py --listen on
   ```
   This installs two free packages (`vosk`, `sounddevice`) and downloads a 40 MB offline speech model.
3. Restart the helper:
   ```
   Stop-Process -Name pythonw -ErrorAction SilentlyContinue; Start-Process pythonw jarvis-helper.py
   ```
4. Wait about 30 seconds. **Me → Laptop** should show **🎤 hears "Jarvis"**.

How to use it:
- Say "Jarvis" and it chimes. Then say your request, or say it all in one go: "Jarvis, open Notepad and type hello".
- It answers out loud. For about 7 seconds afterwards you can keep talking without saying "Jarvis".
- Say "Jarvis" while it's talking to cut it off. "Jarvis, stop" just makes it go quiet.
- Everything also shows in the app's chat history.

Privacy: the wake word is detected offline on the laptop. Audio leaves the laptop only after you say "Jarvis", and only that one request is sent. Speech-to-text uses your free Groq key (Whisper), with Gemini as a backup.

If it can't hear you, go to Windows **Settings → Privacy & security → Microphone** and turn on **Let desktop apps access your microphone**.

To turn it off, run `python jarvis-helper.py --listen off` and restart the helper.
