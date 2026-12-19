"use client";

import { useEffect, useState } from "react";
import { canSpeak, getVoicePref, setVoicePref, speak, stopSpeaking, voices, type VoicePref } from "@/lib/voice";
import { Button, Card, Select } from "./ui";

const SAMPLE = "Good morning! I'm Jarvis. Your calendar is clear until noon, so it's a great time to focus.";

/** Pick Jarvis's voice from the voices this device has, plus speed and pitch. Saved per device. */
export default function VoiceCard() {
  const [supported] = useState(() => canSpeak());
  const [list, setList] = useState<SpeechSynthesisVoice[]>([]);
  const [pref, setPref] = useState<VoicePref>(() => getVoicePref());

  useEffect(() => {
    if (!supported) return;
    let alive = true;
    voices().then((v) => {
      if (alive) setList([...v].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name)));
    });
    return () => {
      alive = false;
    };
  }, [supported]);

  function update(patch: Partial<VoicePref>) {
    const next = { ...pref, ...patch };
    setPref(next);
    setVoicePref(next);
  }

  if (!supported) {
    return (
      <Card>
        <p className="text-sm text-muted">This browser can&apos;t speak. Try Chrome or Edge.</p>
      </Card>
    );
  }

  return (
    <Card className="space-y-3">
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Voice</span>
        <Select value={pref.voice} onChange={(e) => update({ voice: e.target.value })}>
          <option value="">Automatic (best for your language)</option>
          {list.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name} · {v.lang}
            </option>
          ))}
        </Select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="mb-1 flex justify-between text-muted">
            Speed <span>{pref.rate.toFixed(2)}×</span>
          </span>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.05}
            value={pref.rate}
            onChange={(e) => update({ rate: Number(e.target.value) })}
            className="w-full accent-cyan-400"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 flex justify-between text-muted">
            Pitch <span>{pref.pitch.toFixed(2)}</span>
          </span>
          <input
            type="range"
            min={0.5}
            max={1.5}
            step={0.05}
            value={pref.pitch}
            onChange={(e) => update({ pitch: Number(e.target.value) })}
            className="w-full accent-cyan-400"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => speak(SAMPLE, pref)}>Test voice</Button>
        <Button variant="ghost" onClick={stopSpeaking}>
          Stop
        </Button>
        <span className="text-xs text-muted">Voices come from this device, so your phone may list different ones.</span>
      </div>
    </Card>
  );
}

// Natural/neural English voices first.
function score(v: SpeechSynthesisVoice) {
  return (/natural|neural|online/i.test(v.name) ? 2 : 0) + (v.lang.startsWith("en") ? 1 : 0);
}
