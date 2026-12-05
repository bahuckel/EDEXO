/**
 * Plays a notice chime (shared/noticeSounds.ts) with Web Audio: one oscillator per voice, an exponential rise and fade,
 * an optional glide and low-pass filter. Used by the record chime (noticesClient.tsx) and by the ▶ previews in
 * Options → Notices. Silent where there is no audio device: the chime is optional.
 */
import { chimeVoices, type ChimeVoice } from "@shared/noticeSounds";

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function voice(ac: AudioContext, v: ChimeVoice, t0: number, vol: number): void {
  const t = t0 + v.at;
  const end = t + v.length;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = v.wave;
  o.frequency.setValueAtTime(v.hz, t);
  if (v.toHz) o.frequency.exponentialRampToValueAtTime(v.toHz, end);
  if (v.detune) o.detune.value = v.detune;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v.gain * vol), t + v.attack);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  let out: AudioNode = o;
  if (v.lowpass) {
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = v.lowpass;
    if (v.q) f.Q.value = v.q;
    o.connect(f);
    out = f;
  }
  out.connect(g);
  g.connect(ac.destination);
  o.start(t);
  o.stop(end + 0.05);
}

/** Plays one chime now, at a volume of 0 to 100 %. */
export function playChimeSound(key: string | null | undefined, volume = 100): void {
  if (volume <= 0) return;
  try {
    const ac = audio();
    if (!ac) return;
    const t0 = ac.currentTime + 0.02;
    for (const v of chimeVoices(key)) voice(ac, v, t0, Math.min(1, volume / 100));
  } catch {
    /* no audio device: the chime is optional */
  }
}
