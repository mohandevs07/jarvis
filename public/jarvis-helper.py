#!/usr/bin/env python3
"""
Jarvis Helper: lets your Jarvis control this laptop.

Run it:   python jarvis-helper.py
First run asks for the pairing code from Jarvis (Me -> Laptop -> Pair this laptop).
Start automatically with Windows:   python jarvis-helper.py --startup
Forget the pairing:                 python jarvis-helper.py --reset
Full control (any PowerShell cmd):  python jarvis-helper.py --full-control on   (off to disable)
Listen for "Hey Jarvis" (app closed): python jarvis-helper.py --listen on     (off to disable)
Hear the voices you can pick:       python jarvis-helper.py --voices
Test the voice:                     python jarvis-helper.py --say "Good morning, sir"

It also reads your morning briefing and heads-up nudges out loud, even when the
Jarvis app is closed (turn this off per laptop in Me -> Laptop).

Safety: by default it only does a fixed list of things (apps, links, typing, shortcuts,
volume, brightness, Wi-Fi, Bluetooth, power, files in your home folder, screenshots).
Running any PowerShell command needs "full control", which is OFF until you turn it on.
It updates itself from your Jarvis site when a new version comes out.
Needs only Python 3.8+. Listening for "Hey Jarvis" also needs free packages (openwakeword,
sounddevice) and a tiny offline wake-word model; --listen on installs them for you.

Privacy: the wake word is detected offline on this laptop. Audio only leaves it after you say
"Hey Jarvis", and only that one request is sent to your Jarvis to be understood.
"""

import base64
import ctypes
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

VERSION = "1.6"
APP_URL = "https://jarvis-lake-zeta.vercel.app"  # where updates come from
UPDATE_EVERY = 6 * 3600
ANNOUNCE_EVERY = 10
CONFIG = Path.home() / ".jarvis-helper.json"
POLL_SECONDS = 1.5
INFO_EVERY = 30
IS_WIN = sys.platform == "win32"
IS_MAC = sys.platform == "darwin"

# Friendly names -> what to launch. Anything else is looked up in the Start menu.
WIN_APPS = {
    "chrome": "chrome", "google chrome": "chrome", "browser": "chrome",
    "edge": "msedge", "microsoft edge": "msedge", "firefox": "firefox", "brave": "brave",
    "vs code": "code", "vscode": "code", "visual studio code": "code", "code": "code",
    "notepad": "notepad", "calculator": "calc", "calc": "calc", "paint": "mspaint",
    "file explorer": "explorer", "explorer": "explorer", "files": "explorer",
    "settings": "ms-settings:", "camera": "microsoft.windows.camera:", "store": "ms-windows-store:",
    "spotify": "spotify:", "whatsapp": "whatsapp:", "telegram": "tg:", "discord": "discord:",
    "word": "winword", "excel": "excel", "powerpoint": "powerpnt", "outlook": "outlook",
    "terminal": "wt", "task manager": "taskmgr", "snipping tool": "ms-screenclip:",
    "youtube": "https://www.youtube.com", "gmail": "https://mail.google.com",
    "calendar": "https://calendar.google.com", "github": "https://github.com",
    "chatgpt": "https://chatgpt.com", "claude": "https://claude.ai",
}


# ---------------------------------------------------------------- setup

def load_config():
    if CONFIG.exists():
        try:
            return json.loads(CONFIG.read_text())
        except Exception:
            pass
    return None


def pair():
    print("\nJarvis Helper setup")
    print("In Jarvis, open Me -> Laptop -> Pair this laptop, and copy the code.\n")
    while True:
        code = input("Paste the pairing code here: ").strip()
        try:
            data = json.loads(base64.urlsafe_b64decode(code + "=" * (-len(code) % 4)))
            cfg = {"url": data["u"].rstrip("/"), "key": data["k"], "token": data["t"]}
            rpc(cfg, "device_poll", {"p_token": cfg["token"], "p_info": system_info()})
            CONFIG.write_text(json.dumps(cfg))
            try:
                os.chmod(CONFIG, 0o600)
            except Exception:
                pass
            print("Paired! Jarvis can now control this laptop.\n")
            return cfg
        except urllib.error.HTTPError as e:
            print(f"That code didn't work ({e.code}). Make a new one in Jarvis and try again.")
        except Exception as e:
            print(f"That doesn't look like a pairing code ({e}). Try again.")


def install_startup():
    if not IS_WIN:
        print("Auto-start is set up for Windows only. On Mac/Linux, add this to your login items:")
        print(f'  "{sys.executable}" "{Path(__file__).resolve()}"')
        return
    startup = Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs/Startup"
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    exe = pythonw if pythonw.exists() else Path(sys.executable)
    bat = startup / "Jarvis Helper.bat"
    bat.write_text(f'@echo off\nstart "" "{exe}" "{Path(__file__).resolve()}"\n')
    print(f"Done. Jarvis Helper will start quietly every time you sign in to Windows.\n({bat})")


# ---------------------------------------------------------------- Supabase

def rpc(cfg, fn, body):
    req = urllib.request.Request(
        f"{cfg['url']}/rest/v1/rpc/{fn}",
        data=json.dumps(body).encode(),
        headers={"apikey": cfg["key"], "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


# ---------------------------------------------------------------- speaking

_speaker = None  # the running speech process, so two messages never talk over each other


def clean_for_speech(text):
    text = re.sub(r"```.*?```", " (I've put the details on screen.) ", text, flags=re.S)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"[*_#>]", "", text)
    text = re.sub(r"^\s*[-•]\s+", "", text, flags=re.M)
    text = re.sub(r"https?://\S+", "", text)
    # Emoji and other symbols don't read well.
    text = "".join(
        ch for ch in text if (ord(ch) < 0x2190 or 0x3000 <= ord(ch) < 0x1F000) and not 0xFE00 <= ord(ch) <= 0xFE0F and ch != "\u200d"
    )
    text = re.sub(r"\s*\n\s*", "\n", text.strip())
    text = re.sub(r"(?<![.!?:,])\n", ". ", text).replace("\n", " ")
    text = re.sub(r"\.\s*\.", ".", text)
    return re.sub(r"\s+", " ", text).strip()


def say(text, cfg=None, wait=False):
    """Speaks text with the computer's own voice (Windows SAPI, macOS say, Linux spd-say/espeak)."""
    global _speaker
    text = clean_for_speech(text)
    if not text:
        return
    if _speaker and _speaker.poll() is None:
        _speaker.wait()  # finish the previous message first
    voice = (cfg or {}).get("voice", "")
    rate = int((cfg or {}).get("rate", 0))
    env = dict(os.environ, JARVIS_SAY=text, JARVIS_VOICE=voice)
    if IS_WIN:
        # Text goes through an environment variable, never into the command itself.
        script = (
            "Add-Type -AssemblyName System.Speech;"
            "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
            "if($env:JARVIS_VOICE){try{$s.SelectVoice($env:JARVIS_VOICE)}catch{}}"
            "else{$m=$s.GetInstalledVoices()|%{$_.VoiceInfo}|?{$_.Gender -eq 'Male' -and $_.Culture.Name -like 'en*'}|Select -First 1;if($m){$s.SelectVoice($m.Name)}}"
            f"$s.Rate={rate};$s.Speak($env:JARVIS_SAY)"
        )
        flags = 0x08000000  # CREATE_NO_WINDOW
        _speaker = subprocess.Popen(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], env=env, creationflags=flags
        )
    elif IS_MAC:
        _speaker = subprocess.Popen(["say"] + (["-v", voice] if voice else []) + [text])
    else:
        tool = shutil.which("spd-say") or shutil.which("espeak")
        if not tool:
            return
        _speaker = subprocess.Popen([tool, text])
    if wait:
        _speaker.wait()


def stop_speaking():
    """Stops whatever the laptop is saying right now."""
    global _speaker
    if _speaker and _speaker.poll() is None:
        try:
            _speaker.kill()
        except Exception:
            pass


def is_speaking():
    return bool(_speaker and _speaker.poll() is None)


def list_voices():
    if IS_WIN:
        subprocess.run([
            "powershell", "-NoProfile", "-Command",
            "Add-Type -AssemblyName System.Speech;(New-Object System.Speech.Synthesis.SpeechSynthesizer)"
            ".GetInstalledVoices()|%{$_.VoiceInfo.Name + '  (' + $_.VoiceInfo.Gender + ', ' + $_.VoiceInfo.Culture + ')'}",
        ])
        print('\nPick one:  python jarvis-helper.py --voice "Microsoft David Desktop"')
    elif IS_MAC:
        subprocess.run(["say", "-v", "?"])
    else:
        print("Uses spd-say or espeak's default voice.")


def announce(cfg):
    items = rpc(cfg, "device_announcements", {"p_token": cfg["token"]}) or []
    for m in items:
        print(f"[jarvis] speaking {m.get('kind')}")
        say(m.get("content", ""), cfg)


# ---------------------------------------------------------------- listening for "Jarvis"

WAKE_MODEL = "hey_jarvis"  # openWakeWord's free pretrained "Hey Jarvis" model (~1 MB), runs offline
WAKE_THRESHOLD = 0.5
RATE = 16000
BLOCK = 3840  # 0.24 s of audio per block (3 x the 80 ms frames the wake model uses)
LISTEN = {"state": "off", "error": None}


def listen_deps(install=False):
    """Imports openwakeword + sounddevice, installing them first if asked."""
    try:
        import numpy  # noqa: F401
        import openwakeword  # noqa: F401
        import sounddevice  # noqa: F401
        return True
    except ImportError:
        if not install:
            return False
    print("Installing the free wake-word packages (openwakeword, sounddevice)… this takes a minute or two.")
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--user", "--upgrade", "openwakeword", "sounddevice"])
    if r.returncode != 0:
        print("Couldn't install them. Try:  python -m pip install openwakeword sounddevice")
        return False
    import importlib
    import site
    try:
        site.addsitedir(site.getusersitepackages())
    except Exception:
        pass
    importlib.invalidate_caches()
    try:
        import numpy  # noqa: F401,F811
        import openwakeword  # noqa: F401,F811
        import sounddevice  # noqa: F401,F811
        return True
    except ImportError:
        print("Installed. Start the helper again to use it.")
        return False


def load_model():
    import openwakeword.utils
    from openwakeword.model import Model
    openwakeword.utils.download_models(model_names=[WAKE_MODEL])  # only downloads the first time
    return Model(wakeword_models=[WAKE_MODEL], inference_framework="onnx")


def rms(block):
    """Loudness of a block of 16-bit audio."""
    import array
    a = array.array("h", block)
    if not a:
        return 0
    step = 4  # every 4th sample is plenty and 4x cheaper
    n = 0
    total = 0
    for i in range(0, len(a), step):
        total += a[i] * a[i]
        n += 1
    return (total / n) ** 0.5


def chime(kind="wake"):
    """Short beep: wake = "I'm listening", done = "got it", miss = "didn't catch that"."""
    if not IS_WIN:
        return
    import winsound
    tones = {"wake": [(880, 90), (1320, 110)], "done": [(1320, 70)], "miss": [(660, 120), (440, 160)]}[kind]
    threading.Thread(target=lambda: [winsound.Beep(f, d) for f, d in tones], daemon=True).start()


def to_wav(frames):
    import io
    import wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(frames))
    return buf.getvalue()


def ask_jarvis(cfg, wav):
    """Sends one spoken request to your Jarvis; returns its JSON answer."""
    url = (cfg.get("app") or APP_URL).rstrip("/") + "/api/device/voice"
    req = urllib.request.Request(url, data=wav, method="POST",
                                 headers={"Authorization": f"Bearer {cfg['token']}", "Content-Type": "audio/wav"})
    try:
        with urllib.request.urlopen(req, timeout=70) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return {"error": json.loads(e.read() or b"{}").get("error") or f"error {e.code}"}
        except Exception:
            return {"error": f"error {e.code}"}


class Listener:
    """
    Always-on, offline wake word ("Hey Jarvis", openWakeWord), then:
    record the request until you stop talking -> Jarvis understands and does it -> says the reply.
    Say "Hey Jarvis" while it's talking to cut it off. After a reply you have a few seconds to
    keep talking without saying "Jarvis" again.
    """

    FOLLOW_UP = 7.0     # seconds after a reply where no wake word is needed
    START_WAIT = 6.0    # after "Jarvis", wait this long for the request to start
    END_SILENCE = 1.0   # this much quiet ends the request
    MAX_REQUEST = 20.0  # longest request

    def __init__(self, cfg):
        import queue
        self.cfg = cfg
        self.q = queue.Queue()
        self.noise = 300.0  # background loudness, learned as it runs
        self.follow_until = 0.0
        self.job = 0       # the newest request; older answers stay silent
        self.saying = ""   # the reply being spoken, so Jarvis can't wake itself up

    def loud(self, level):
        return level > max(450.0, self.noise * 2.8)

    def _audio(self, indata, frames, t, status):
        self.q.put(bytes(indata))

    def run(self):
        import collections
        import numpy as np
        import sounddevice as sd
        LISTEN.update(state="loading", error=None)
        try:
            model = load_model()
        except Exception as e:
            LISTEN.update(state="error", error=f"wake-word model: {e}")
            print(f"[jarvis] couldn't load the wake-word model: {e}")
            return
        ring = collections.deque(maxlen=8)  # last ~2 s, so "Hey Jarvis, open notepad" in one breath isn't cut
        debug = sys.stdout is not None and sys.stdout.isatty()
        with sd.RawInputStream(samplerate=RATE, blocksize=BLOCK, dtype="int16", channels=1, callback=self._audio):
            LISTEN.update(state="listening", error=None)
            print('[jarvis] listening for "Hey Jarvis"…')
            while True:
                block = self.q.get()
                ring.append(block)
                level = rms(block)
                if not self.loud(level):
                    self.noise = self.noise * 0.97 + level * 0.03
                # Follow-up: right after a reply, just start talking.
                if time.time() < self.follow_until and not is_speaking() and self.loud(level):
                    self.follow_until = 0
                    model.reset()
                    self.request(list(ring)[-3:], chime_first=False)
                    ring.clear()
                    continue
                score = max(model.predict(np.frombuffer(block, dtype=np.int16)).values() or [0])
                if debug and score > 0.15:
                    print(f"[jarvis] (mic) sounded like \"Hey Jarvis\": {score:.0%}")
                if score >= WAKE_THRESHOLD:
                    model.reset()
                    if is_speaking() and "jarvis" in self.saying.lower():
                        continue  # it's saying its own name, not you
                    stop_speaking()  # "Hey Jarvis" while it's talking = stop and listen
                    self.request(list(ring))
                    ring.clear()

    def request(self, pre, chime_first=True):
        """Records one request (starting with the audio just before), sends it, speaks the answer."""
        if chime_first:
            chime("wake")
        frames = list(pre)
        started = False  # has the request itself started (after "Jarvis")?
        quiet = 0.0
        n = 0
        while True:
            block = self.q.get()
            frames.append(block)
            n += 1
            if self.loud(rms(block)) and (n > 1 or not chime_first):  # first block may be the beep
                started, quiet = True, 0.0
            else:
                quiet += BLOCK / RATE
            elapsed = n * BLOCK / RATE  # audio time, so a slow PC can't cut you off
            if started and quiet >= self.END_SILENCE:
                break
            if not started and elapsed > self.START_WAIT:
                chime("miss")
                return
            if elapsed > self.MAX_REQUEST:
                break
        chime("done")
        self.job += 1
        threading.Thread(target=self.answer, args=(to_wav(frames), self.job, chime_first), daemon=True).start()

    def answer(self, wav, job, woke=True):
        try:
            res = ask_jarvis(self.cfg, wav)
            if res.get("error"):
                print(f"[jarvis] voice request failed: {res['error']}")
                if job != self.job:
                    return
                say("Sorry sir, I couldn't do that. " + str(res["error"])[:120], self.cfg)
                return
            print(f"[jarvis] heard: {res.get('heard')!r}")
            if job != self.job:
                return  # you asked something newer meanwhile; its answer will speak
            if res.get("listen"):
                # Only "Jarvis" was heard: keep listening for the request.
                # (A follow-up that was just background noise ends quietly instead.)
                if woke:
                    self.follow_until = time.time() + self.FOLLOW_UP
                    chime("wake")
                return
            reply = res.get("reply") or ""
            if reply:
                print(f"[jarvis] reply: {reply[:200]}")
                self.saying = reply
                say(reply, self.cfg, wait=True)
                self.saying = ""
                if job == self.job:
                    self.follow_until = time.time() + self.FOLLOW_UP
        except Exception as e:
            print(f"[jarvis] voice request failed: {e}")


def start_listener(cfg):
    if not cfg.get("listen"):
        return
    if not listen_deps():
        LISTEN.update(state="error", error="wake-word packages missing: run  python jarvis-helper.py --listen on")
        print("[jarvis] listening is on but openwakeword/sounddevice aren't installed. Run: python jarvis-helper.py --listen on")
        return

    def loop():
        while True:
            try:
                Listener(cfg).run()
            except Exception as e:
                LISTEN.update(state="error", error=f"microphone: {e}")
                print(f"[jarvis] microphone problem ({e}), retrying in 30 s…")
            time.sleep(30)

    threading.Thread(target=loop, daemon=True).start()


# ---------------------------------------------------------------- actions

def press(vk, times=1):
    for _ in range(times):
        ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
        ctypes.windll.user32.keybd_event(vk, 0, 2, 0)
        time.sleep(0.02)


def launch(target):
    if IS_WIN:
        os.startfile(target)  # works for exe names on PATH/App Paths, URIs and shortcuts
    elif IS_MAC:
        subprocess.Popen(["open", target] if "://" in target or target.endswith(":") else ["open", "-a", target])
    else:
        subprocess.Popen(["xdg-open", target] if "://" in target else [target])


def find_start_menu(name):
    """Finds an installed app's Start menu shortcut by name (Windows)."""
    roots = [
        Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Microsoft/Windows/Start Menu/Programs",
        Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
    ]
    want = re.sub(r"[^a-z0-9]", "", name.lower())
    best = None
    for root in roots:
        if not root.exists():
            continue
        for lnk in root.rglob("*.lnk"):
            stem = re.sub(r"[^a-z0-9]", "", lnk.stem.lower())
            if "uninstall" in stem:
                continue
            if stem == want:
                return lnk
            if want in stem and (best is None or len(lnk.stem) < len(best.stem)):
                best = lnk
    return best


def open_app(args):
    name = str(args.get("name", "")).strip()
    if not name:
        raise ValueError("Which app?")
    key = name.lower()
    if IS_WIN:
        target = WIN_APPS.get(key)
        if target:
            launch(target)
            return {"opened": name}
        lnk = find_start_menu(name)
        if lnk:
            launch(str(lnk))
            return {"opened": lnk.stem}
        raise ValueError(f"I couldn't find an app called '{name}' on this laptop.")
    launch(name)
    return {"opened": name}


def open_url(args):
    url = str(args.get("url", "")).strip()
    if not re.match(r"^https?://", url, re.I):
        raise ValueError("Only http(s) links can be opened.")
    webbrowser.open(url)
    return {"opened": url}


def play_youtube(args):
    q = str(args.get("query", "")).strip()
    if not q:
        raise ValueError("What should I play?")
    search = "https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(q)
    try:
        req = urllib.request.Request(search, headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "en"})
        html = urllib.request.urlopen(req, timeout=8).read().decode("utf-8", "ignore")
        vid = re.search(r'"videoId":"([\w-]{11})"', html)
        if vid:
            webbrowser.open(f"https://www.youtube.com/watch?v={vid.group(1)}")
            return {"playing": q}
    except Exception:
        pass
    webbrowser.open(search)
    return {"opened_search": q}


def search_web(args):
    q = str(args.get("query", "")).strip()
    webbrowser.open("https://www.google.com/search?q=" + urllib.parse.quote_plus(q))
    return {"searched": q}


def volume(args):
    level = str(args.get("level", "")).strip().lower()
    if IS_WIN:
        up, down, mute = 0xAF, 0xAE, 0xAD  # each press = 2%
        if level == "mute":
            press(mute)
        elif level == "up":
            press(up, 5)
        elif level == "down":
            press(down, 5)
        elif level.isdigit():
            press(down, 50)
            press(up, round(min(int(level), 100) / 2))
        else:
            raise ValueError("Volume level should be up, down, mute or 0-100.")
        return {"volume": level}
    if IS_MAC:
        if level == "mute":
            script = "set volume output muted true"
        elif level in ("up", "down"):
            sign = "+" if level == "up" else "-"
            script = f"set volume output volume ((output volume of (get volume settings)) {sign} 10)"
        else:
            script = f"set volume output volume {int(level)}"
        subprocess.run(["osascript", "-e", script], check=True)
        return {"volume": level}
    raise ValueError("Volume control isn't supported on this system yet.")


def media(args):
    key = str(args.get("key", "play_pause"))
    if not IS_WIN:
        raise ValueError("Media keys are supported on Windows only for now.")
    press({"play_pause": 0xB3, "next": 0xB0, "previous": 0xB1}.get(key, 0xB3))
    return {"media": key}


def lock_screen(_args):
    if IS_WIN:
        ctypes.windll.user32.LockWorkStation()
    elif IS_MAC:
        subprocess.run(["pmset", "displaysleepnow"])
    else:
        subprocess.run(["loginctl", "lock-session"])
    return {"locked": True}


def system_status(_args=None):
    info = {"os": f"{platform.system()} {platform.release()}", "machine": platform.node()}
    try:
        total, used, free = shutil.disk_usage(Path.home().anchor or "/")
        info["disk_free_gb"] = round(free / 1e9, 1)
        info["disk_used_pct"] = round(used / total * 100)
    except Exception:
        pass
    if IS_WIN:
        class POWER(ctypes.Structure):
            _fields_ = [("ac", ctypes.c_ubyte), ("flag", ctypes.c_ubyte), ("pct", ctypes.c_ubyte),
                        ("saver", ctypes.c_ubyte), ("life", ctypes.c_ulong), ("full", ctypes.c_ulong)]

        class MEM(ctypes.Structure):
            _fields_ = [("len", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong),
                        ("avail", ctypes.c_ulonglong), ("tp", ctypes.c_ulonglong), ("ap", ctypes.c_ulonglong),
                        ("tv", ctypes.c_ulonglong), ("av", ctypes.c_ulonglong), ("ave", ctypes.c_ulonglong)]

        p = POWER()
        if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(p)) and p.pct != 255:
            info["battery_pct"] = p.pct
            info["charging"] = p.ac == 1
        m = MEM()
        m.len = ctypes.sizeof(MEM)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
            info["memory_used_pct"] = m.load
            info["memory_total_gb"] = round(m.total / 1e9, 1)
        info["uptime_hours"] = round(ctypes.windll.kernel32.GetTickCount64() / 3.6e6, 1)
    return info



# --- Windows input: typing and key combos (SendInput) ----------------------------

if IS_WIN:
    from ctypes import wintypes

    ULONG_PTR = ctypes.c_size_t

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                    ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ULONG_PTR)]

    class _INPUTUNION(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("u", _INPUTUNION)]

    def _send(inputs):
        arr = (INPUT * len(inputs))(*inputs)
        ctypes.windll.user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))

    def _key(vk=0, scan=0, flags=0):
        i = INPUT()
        i.type = 1  # INPUT_KEYBOARD
        i.u.ki = KEYBDINPUT(vk, scan, flags, 0, 0)
        return i

KEYUP, UNICODE = 0x0002, 0x0004
VK = {
    "ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B, "windows": 0x5B,
    "enter": 0x0D, "return": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B, "space": 0x20,
    "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "home": 0x24, "end": 0x23,
    "pageup": 0x21, "pagedown": 0x22, "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "insert": 0x2D, "printscreen": 0x2C, "capslock": 0x14,
    **{f"f{i}": 0x6F + i for i in range(1, 13)},
}


def type_text(args):
    text = str(args.get("text", ""))
    if not text:
        raise ValueError("What should I type?")
    if not IS_WIN:
        raise ValueError("Typing is supported on Windows for now.")
    time.sleep(float(args.get("delay", 1.2)))  # let a just-opened window come to the front
    text = text.replace("\\n", "\n").replace("\r\n", "\n")
    for ch in text[:5000]:
        if ch == "\n":
            _send([_key(0x0D), _key(0x0D, flags=KEYUP)])
        else:
            code = ord(ch)
            if code > 0xFFFF:  # characters outside the basic plane go as surrogate pairs
                code -= 0x10000
                units = [0xD800 + (code >> 10), 0xDC00 + (code & 0x3FF)]
            else:
                units = [code]
            for u in units:
                _send([_key(0, u, UNICODE), _key(0, u, UNICODE | KEYUP)])
        time.sleep(0.004)
    return {"typed": len(text)}


def press_keys(args):
    combo = str(args.get("keys", "")).lower().replace(" ", "")
    if not combo:
        raise ValueError("Which keys?")
    if not IS_WIN:
        raise ValueError("Keyboard shortcuts are supported on Windows for now.")
    codes = []
    for part in combo.split("+"):
        if part in VK:
            codes.append(VK[part])
        elif len(part) == 1 and part.isalnum():
            codes.append(ord(part.upper()))
        else:
            raise ValueError(f"I don't know the key '{part}'.")
    time.sleep(0.3)
    _send([_key(c) for c in codes] + [_key(c, flags=KEYUP) for c in reversed(codes)])
    return {"pressed": combo}


# --- PowerShell helpers ------------------------------------------------------------

def ps(script, env=None, timeout=30):
    """Runs a fixed PowerShell script. Values are passed in environment variables, never pasted into code."""
    out = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
        capture_output=True, text=True, timeout=timeout, env=dict(os.environ, **(env or {})),
        creationflags=0x08000000 if IS_WIN else 0,
    )
    if out.returncode != 0 and out.stderr.strip():
        raise RuntimeError(out.stderr.strip().splitlines()[-1][:300])
    return out.stdout.strip()


RADIO_SCRIPT = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
Function Await($t, $type) { $n = $asTask.MakeGenericMethod($type).Invoke($null, @($t)); $n.Wait(-1) | Out-Null; $n.Result }
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$r = $radios | ? { $_.Kind -eq $env:JARVIS_KIND } | Select -First 1
if (-not $r) { 'none'; exit }
if ($env:JARVIS_STATE -ne 'status') { Await ($r.SetStateAsync($env:JARVIS_STATE)) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null; Start-Sleep -Milliseconds 400 }
$r.State
"""


def _radio(kind, args):
    state = str(args.get("state", "status")).lower()
    if state not in ("on", "off", "status"):
        raise ValueError("Say on, off or status.")
    if not IS_WIN:
        raise ValueError("This is supported on Windows for now.")
    res = ps(RADIO_SCRIPT, {"JARVIS_KIND": kind, "JARVIS_STATE": {"on": "On", "off": "Off"}.get(state, "status")})
    if res.strip().lower() == "none":
        raise ValueError(f"No {kind} adapter found on this laptop.")
    return {kind.lower(): res.strip().lower() or state}


def wifi(args):
    return _radio("WiFi", args)


def bluetooth(args):
    return _radio("Bluetooth", args)


def brightness(args):
    level = str(args.get("level", "")).strip().lower()
    if not IS_WIN:
        raise ValueError("Brightness control is supported on Windows laptops for now.")
    current = ps("(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select -First 1).CurrentBrightness")
    if not current:
        raise ValueError("This screen doesn't allow brightness control (external monitors usually don't).")
    now = int(current)
    target = {"up": now + 20, "down": now - 20}.get(level, int(level) if level.isdigit() else now)
    target = max(0, min(100, target))
    ps("(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods | Select -First 1).WmiSetBrightness(1, [int]$env:JARVIS_LEVEL)",
       {"JARVIS_LEVEL": str(target)})
    return {"brightness": target}


def power(args):
    mode = str(args.get("mode", "")).lower()
    if not IS_WIN:
        raise ValueError("Power control is supported on Windows for now.")
    if mode == "sleep":
        subprocess.Popen(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"])
        return {"power": "going to sleep"}
    if mode in ("shutdown", "restart"):
        subprocess.run(["shutdown", "/s" if mode == "shutdown" else "/r", "/t", "30", "/c", "Jarvis: shutting down in 30 seconds."])
        return {"power": f"{mode} in 30 seconds (say 'cancel shutdown' to stop it)"}
    if mode == "cancel":
        subprocess.run(["shutdown", "/a"])
        return {"power": "cancelled"}
    raise ValueError("Power mode should be sleep, shutdown, restart or cancel.")


PROCESS_NAMES = {
    "chrome": "chrome", "google chrome": "chrome", "edge": "msedge", "firefox": "firefox", "brave": "brave",
    "vs code": "Code", "vscode": "Code", "visual studio code": "Code", "code": "Code",
    "notepad": "Notepad", "calculator": "CalculatorApp", "spotify": "Spotify", "whatsapp": "WhatsApp",
    "word": "WINWORD", "excel": "EXCEL", "powerpoint": "POWERPNT", "outlook": "OUTLOOK",
    "telegram": "Telegram", "discord": "Discord", "paint": "mspaint", "file explorer": "explorer",
}


def close_app(args):
    name = str(args.get("name", "")).strip()
    if not name:
        raise ValueError("Which app?")
    proc = PROCESS_NAMES.get(name.lower(), re.sub(r"[^\w.-]", "", name))
    if proc.lower() in ("explorer", "jarvis-helper", "python", "pythonw", "powershell", "csrss", "winlogon", "svchost"):
        raise ValueError(f"I won't close {name}; it's part of Windows or Jarvis itself.")
    if IS_WIN:
        out = subprocess.run(["taskkill", "/IM", f"{proc}.exe"], capture_output=True, text=True, creationflags=0x08000000)
        if out.returncode != 0:
            raise ValueError(f"{name} doesn't seem to be open.")
    else:
        subprocess.run(["pkill", "-i", proc])
    return {"closed": name}


def screenshot(_args):
    if not IS_WIN:
        raise ValueError("Screenshots are supported on Windows for now.")
    folder = Path.home() / "Pictures" / "Jarvis"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / time.strftime("screenshot-%Y%m%d-%H%M%S.png")
    ps("Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
       "$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;"
       "$bmp=New-Object Drawing.Bitmap $b.Width,$b.Height;$g=[Drawing.Graphics]::FromImage($bmp);"
       "$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);$bmp.Save($env:JARVIS_PATH)", {"JARVIS_PATH": str(path)})
    return {"saved": str(path)}


SPECIAL_DIRS = {"desktop": "Desktop", "documents": "Documents", "downloads": "Downloads", "pictures": "Pictures",
                "music": "Music", "videos": "Videos", "home": ""}


def home_path(raw, default_dir="Documents"):
    """Resolves a path inside the user's home folder only (no system folders)."""
    raw = str(raw or "").strip().strip('"')
    if not raw:
        raise ValueError("Which file or folder?")
    home = Path.home()
    first = re.split(r"[\\/]", raw)[0].lower()
    if first in SPECIAL_DIRS:
        rest = raw[len(first):].lstrip("\\/")
        p = home / SPECIAL_DIRS[first] / rest
    elif Path(raw).is_absolute():
        p = Path(raw)
    else:
        p = home / default_dir / raw
    p = p.resolve()
    if home.resolve() not in [p, *p.parents]:
        raise ValueError("For safety I only work with files inside your user folder.")
    return p


def create_file(args):
    p = home_path(args.get("path"))
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists():
        stem, n = p.stem, 1
        while p.exists():
            p = p.with_name(f"{stem} ({n}){p.suffix}")
            n += 1
    p.write_text(str(args.get("text", "")).replace("\\n", "\n"), encoding="utf-8")
    return {"created": str(p)}


def open_path(args):
    p = home_path(args.get("path"), default_dir="")
    if not p.exists():
        raise ValueError(f"I can't find {p}.")
    launch(str(p))
    return {"opened": str(p)}


def clipboard(args):
    text = str(args.get("text", ""))
    if IS_WIN:
        ps("Set-Clipboard -Value $env:JARVIS_TEXT", {"JARVIS_TEXT": text})
    elif IS_MAC:
        subprocess.run(["pbcopy"], input=text, text=True)
    else:
        raise ValueError("Clipboard is supported on Windows and Mac.")
    return {"copied": len(text)}


CFG_REF = {}  # the live config, so full control can be switched without restarting


def run_command(args):
    if not CFG_REF.get("full_control"):
        raise ValueError("Full control is off. To allow any command, run on the laptop: python jarvis-helper.py --full-control on")
    cmd = str(args.get("command", "")).strip()
    if not cmd:
        raise ValueError("Which command?")
    shell = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd] if IS_WIN else ["bash", "-lc", cmd]
    out = subprocess.run(shell, capture_output=True, text=True, timeout=30, cwd=str(Path.home()),
                         creationflags=0x08000000 if IS_WIN else 0)
    output = (out.stdout + ("\n" + out.stderr if out.stderr.strip() else "")).strip()
    return {"exit_code": out.returncode, "output": output[-4000:] or "(no output)"}


def system_info():
    return {"os": f"{platform.system()} {platform.release()}", "helper": VERSION, "machine": platform.node(),
            "full_control": bool(CFG_REF.get("full_control")),
            "listening": LISTEN["state"] == "listening", "listen_state": LISTEN["state"], "listen_error": LISTEN["error"]}


ACTIONS = {
    "open_app": open_app,
    "close_app": close_app,
    "open_url": open_url,
    "play_youtube": play_youtube,
    "search_web": search_web,
    "type_text": type_text,
    "press_keys": press_keys,
    "system_status": system_status,
    "volume": volume,
    "media": media,
    "brightness": brightness,
    "wifi": wifi,
    "bluetooth": bluetooth,
    "power": power,
    "lock_screen": lock_screen,
    "screenshot": screenshot,
    "create_file": create_file,
    "open_path": open_path,
    "clipboard": clipboard,
    "run_command": run_command,
}


# ---------------------------------------------------------------- self-update

def check_update(cfg):
    """Downloads a newer jarvis-helper.py from your Jarvis site, checks it, swaps it in and restarts."""
    url = (cfg.get("app") or APP_URL).rstrip("/") + "/jarvis-helper.py"
    try:
        req = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
        code = urllib.request.urlopen(req, timeout=15).read().decode("utf-8")
    except Exception:
        return
    m = re.search(r'^VERSION = "([\d.]+)"', code, re.M)
    if not m or tuple(map(int, m.group(1).split("."))) <= tuple(map(int, VERSION.split("."))):
        return
    me = Path(__file__).resolve()
    tmp = me.with_suffix(".new")
    tmp.write_text(code, encoding="utf-8")
    try:
        compile(code, str(tmp), "exec")  # never swap in a broken file
    except SyntaxError:
        tmp.unlink(missing_ok=True)
        return
    os.replace(tmp, me)
    print(f"[jarvis] updated to {m.group(1)}, restarting…")
    restart_self(me)


def restart_self(script):
    """Starts the (new) helper again. Windows doesn't quote arguments for execv, so paths with a
    space (like C:\\Users\\First Last) break it; start a fresh process there instead."""
    if IS_WIN:
        subprocess.Popen([sys.executable, str(script)] + sys.argv[1:])
        sys.exit(0)
    os.execv(sys.executable, [sys.executable, str(script)] + sys.argv[1:])


# ---------------------------------------------------------------- main loop

def main():
    if "--reset" in sys.argv:
        CONFIG.unlink(missing_ok=True)
        print("Pairing removed.")
        return
    if "--startup" in sys.argv:
        install_startup()
        return
    if "--voices" in sys.argv:
        list_voices()
        return
    if "--full-control" in sys.argv:
        cfg = load_config() or pair()
        i = sys.argv.index("--full-control")
        on = (sys.argv[i + 1] if len(sys.argv) > i + 1 else "on").lower() in ("on", "yes", "true", "1")
        cfg["full_control"] = on
        CONFIG.write_text(json.dumps(cfg))
        print("Full control is ON: Jarvis can run any PowerShell command on this laptop." if on
              else "Full control is OFF: Jarvis can only use its built-in safe actions.")
        print("The running helper picks this up within 30 seconds.")
        return
    if "--listen" in sys.argv:
        cfg = load_config() or pair()
        i = sys.argv.index("--listen")
        on = (sys.argv[i + 1] if len(sys.argv) > i + 1 else "on").lower() in ("on", "yes", "true", "1")
        if on:
            if not listen_deps(install=True):
                return
            print("Getting the offline wake-word model (a few MB, only the first time)…")
            try:
                load_model()
            except Exception as e:
                print(f"Couldn't download the wake-word model: {e}. Check your internet and try again.")
                return
        cfg["listen"] = on
        CONFIG.write_text(json.dumps(cfg))
        if on:
            print('Listening is ON. Say "Hey Jarvis, ..." anytime, even with the Jarvis app closed.')
            print("Restart the helper to start listening:")
            print("  Stop-Process -Name pythonw -ErrorAction SilentlyContinue; Start-Process pythonw jarvis-helper.py")
            print("If it can't hear you: Windows Settings > Privacy & security > Microphone > allow desktop apps.")
        else:
            print("Listening is OFF. Restart the helper to apply.")
        return
    if "--version" in sys.argv:
        print(VERSION)
        return
    if "--say" in sys.argv:
        i = sys.argv.index("--say")
        say(" ".join(sys.argv[i + 1:]) or "Good morning, sir. All systems are online.", load_config(), wait=True)
        return
    if "--voice" in sys.argv or "--rate" in sys.argv:
        cfg = load_config() or pair()
        if "--voice" in sys.argv:
            cfg["voice"] = sys.argv[sys.argv.index("--voice") + 1]
        if "--rate" in sys.argv:
            cfg["rate"] = max(-10, min(10, int(sys.argv[sys.argv.index("--rate") + 1])))
        CONFIG.write_text(json.dumps(cfg))
        say("Voice updated. How do I sound, sir?", cfg, wait=True)
        return
    cfg = load_config() or pair()
    CFG_REF.update(cfg)
    check_update(cfg)
    start_listener(cfg)
    print(f"Jarvis Helper {VERSION} is running. Keep this window open (or use --startup). Ctrl+C to stop.")
    last_update = time.time()
    last_info = 0.0
    last_announce = 0.0
    backoff = POLL_SECONDS
    while True:
        try:
            info = None
            if time.time() - last_info > INFO_EVERY:
                fresh = load_config()  # pick up --full-control / --voice changes without a restart
                if fresh:
                    cfg = fresh
                    CFG_REF.clear()
                    CFG_REF.update(cfg)
                info, last_info = system_info(), time.time()
            if time.time() - last_update > UPDATE_EVERY:
                last_update = time.time()
                check_update(cfg)
            commands = rpc(cfg, "device_poll", {"p_token": cfg["token"], "p_info": info}) or []
            backoff = POLL_SECONDS
            if time.time() - last_announce > ANNOUNCE_EVERY:
                last_announce = time.time()
                try:
                    announce(cfg)
                except urllib.error.HTTPError as e:
                    if e.code != 404:  # 404 = v4.sql not run yet; speaking stays off until then
                        raise
            for c in commands:
                fn = ACTIONS.get(c.get("action"))
                try:
                    if not fn:
                        raise ValueError(f"Unknown action {c.get('action')}")
                    result, ok = fn(c.get("args") or {}), True
                    print(f"[jarvis] {c['action']} -> {result}")
                except Exception as e:
                    result, ok = {"error": str(e)}, False
                    print(f"[jarvis] {c.get('action')} failed: {e}")
                rpc(cfg, "device_result", {"p_token": cfg["token"], "p_id": c["id"], "p_ok": ok, "p_result": result})
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "ignore")
            if "unknown device" in body:
                print("This laptop was removed in Jarvis. Pair it again.")
                CONFIG.unlink(missing_ok=True)
                cfg = pair()
                continue
            print(f"[jarvis] server error {e.code}, retrying…")
            backoff = min(backoff * 2, 60)
        except Exception as e:
            print(f"[jarvis] offline ({e.__class__.__name__}), retrying…")
            backoff = min(backoff * 2, 60)
        time.sleep(backoff)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nBye!")
