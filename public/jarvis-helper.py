#!/usr/bin/env python3
"""
Jarvis Helper: lets your Jarvis control this laptop.

Run it:   python jarvis-helper.py
First run asks for the pairing code from Jarvis (Me -> Laptop -> Pair this laptop).
Start automatically with Windows:   python jarvis-helper.py --startup
Forget the pairing:                 python jarvis-helper.py --reset
Hear the voices you can pick:       python jarvis-helper.py --voices
Test the voice:                     python jarvis-helper.py --say "Good morning, sir"

It also reads your morning briefing and heads-up nudges out loud, even when the
Jarvis app is closed (turn this off per laptop in Me -> Laptop).

Safety: it only does a fixed list of things (open apps and links, YouTube, volume,
media keys, status, lock). It never runs commands sent from the internet.
Needs only Python 3.8+ (no extra packages).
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
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

VERSION = "1.1"
ANNOUNCE_EVERY = 10
CONFIG = Path.home() / ".jarvis-helper.json"
POLL_SECONDS = 2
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


def system_info():
    return {"os": f"{platform.system()} {platform.release()}", "helper": VERSION, "machine": platform.node()}


ACTIONS = {
    "open_app": open_app,
    "open_url": open_url,
    "play_youtube": play_youtube,
    "search_web": search_web,
    "system_status": system_status,
    "volume": volume,
    "media": media,
    "lock_screen": lock_screen,
}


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
    print("Jarvis Helper is running. Keep this window open (or use --startup). Ctrl+C to stop.")
    last_info = 0.0
    last_announce = 0.0
    backoff = POLL_SECONDS
    while True:
        try:
            info = None
            if time.time() - last_info > INFO_EVERY:
                info, last_info = system_info(), time.time()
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
