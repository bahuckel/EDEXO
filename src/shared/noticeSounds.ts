/**
 * The notice chime's sounds (docs/plan-1.4.5.md §4k; owner 2026-12-05: "a re-make of the sounds for the notifications
 * + a few variants with a preview in the options. Current one stays as "Loud Chime" … some more subtle, not longer
 * than 1.5s. Keep it Elite themed if possible").
 *
 * Every sound is synthesised from the voices below (client/noticeSoundPlayer.ts plays them with Web Audio): no audio
 * file, nothing from the game (its sound banks are encrypted and stay untouched). The themes are cockpit-flavoured
 * (panel blips, the discovery scanner's ping, the jump's sweep, comms), the sounds themselves our own. Pure data, so
 * a test can hold each one to 1.5 s without an audio device.
 */

export type ChimeSound = "loud" | "cockpit" | "scanner" | "shimmer" | "comms" | "codex" | "hum";

/** One oscillator: when it starts, how it rises and fades, and an optional glide and low-pass filter. */
export interface ChimeVoice {
  wave: "sine" | "triangle" | "square" | "sawtooth";
  /** Start frequency, Hz. */
  hz: number;
  /** Glides to this frequency over the voice's length, Hz. */
  toHz?: number;
  /** Seconds after the sound starts. */
  at: number;
  /** Seconds to full gain. */
  attack: number;
  /** Seconds from the start of the voice until it has faded out (attack included). */
  length: number;
  /** Peak gain (the loud chime's three tones are 0.16 each). */
  gain: number;
  /** Cents off the frequency, for a slow beat between two voices. */
  detune?: number;
  /** A low-pass filter's cut-off, Hz, and its resonance. */
  lowpass?: number;
  q?: number;
}

export const CHIME_SOUNDS: readonly { key: ChimeSound; label: string; hint: string; voices: readonly ChimeVoice[] }[] = [
  {
    key: "loud",
    label: "Loud chime",
    hint: "The original: three rising bell tones, about a second (the loudest)",
    voices: [1047, 1319, 1568].map((hz, i) => ({ wave: "triangle", hz, at: i * 0.13, attack: 0.015, length: 0.7, gain: 0.16 })),
  },
  {
    key: "cockpit",
    label: "Cockpit confirm",
    hint: "Two quick soft blips, like a panel selection; a fifth of a second",
    voices: [
      { wave: "sine", hz: 1320, at: 0, attack: 0.006, length: 0.11, gain: 0.07, lowpass: 4000 },
      { wave: "sine", hz: 1760, at: 0.075, attack: 0.006, length: 0.14, gain: 0.07, lowpass: 4000 },
    ],
  },
  {
    key: "scanner",
    label: "Scanner ping",
    hint: "A sonar-like ping with a faint echo, as the discovery scanner; just over a second",
    voices: [
      { wave: "sine", hz: 1210, toHz: 1150, at: 0, attack: 0.004, length: 0.9, gain: 0.08, lowpass: 2600 },
      { wave: "triangle", hz: 2420, toHz: 2300, at: 0, attack: 0.004, length: 0.25, gain: 0.015, lowpass: 3200 },
      { wave: "sine", hz: 1180, toHz: 1140, at: 0.3, attack: 0.01, length: 0.8, gain: 0.025, lowpass: 2000 },
    ],
  },
  {
    key: "shimmer",
    label: "Hyperspace shimmer",
    hint: "A quick rising filtered sweep that settles on a soft note; under a second",
    voices: [
      { wave: "sawtooth", hz: 220, toHz: 1100, at: 0, attack: 0.08, length: 0.55, gain: 0.03, lowpass: 1400, q: 6 },
      { wave: "sawtooth", hz: 223, toHz: 1110, at: 0, attack: 0.08, length: 0.55, gain: 0.03, lowpass: 1400, q: 6, detune: 9 },
      { wave: "sine", hz: 1320, at: 0.4, attack: 0.03, length: 0.55, gain: 0.04 },
    ],
  },
  {
    key: "comms",
    label: "Comms tone",
    hint: "One muted bell, slightly detuned, like an incoming message; under a second",
    voices: [
      { wave: "sine", hz: 880, at: 0, attack: 0.008, length: 0.9, gain: 0.07 },
      { wave: "sine", hz: 880, at: 0, attack: 0.008, length: 0.9, gain: 0.035, detune: 7 },
      { wave: "sine", hz: 2210, at: 0, attack: 0.004, length: 0.3, gain: 0.015 },
    ],
  },
  {
    key: "codex",
    label: "Codex entry",
    hint: "Two soft notes a fifth apart, slow to swell; about a second",
    voices: [
      { wave: "sine", hz: 660, at: 0, attack: 0.06, length: 0.75, gain: 0.06 },
      { wave: "sine", hz: 990, at: 0.18, attack: 0.06, length: 0.8, gain: 0.05 },
    ],
  },
  {
    key: "hum",
    label: "Low hum",
    hint: "One warm low pulse, the most subtle; just over half a second",
    voices: [
      { wave: "sine", hz: 196, at: 0, attack: 0.08, length: 0.6, gain: 0.07 },
      { wave: "triangle", hz: 392, at: 0, attack: 0.08, length: 0.5, gain: 0.015, lowpass: 900 },
    ],
  },
];

/** The default (owner 2026-12-05: "Codex entry to be default, leave Loud chime as an option"). */
export const DEFAULT_CHIME_SOUND: ChimeSound = "codex";

export const isChimeSound = (v: unknown): v is ChimeSound => CHIME_SOUNDS.some((s) => s.key === v);

/** A sound's voices; the loud chime for a key the list does not know. */
export function chimeVoices(key: string | null | undefined): readonly ChimeVoice[] {
  return (CHIME_SOUNDS.find((s) => s.key === key) ?? CHIME_SOUNDS[0]!).voices;
}

/** How long a sound rings, seconds: its last voice's end. */
export function chimeLength(key: ChimeSound): number {
  return Math.max(...chimeVoices(key).map((v) => v.at + v.length));
}

/*
  When the chime rings (owner 2026-12-05: "add a volume slider, ring on custom occasions, records, GGGs, notices bar,
  everything you can think of but structured in drawers"): every notice the mail icon can get, by what raised it,
  grouped as the Options drawers show them. Each occasion is off, the default sound, or a sound of its own.
*/
export type ChimeOccasion =
  | "notable"
  | "ggg"
  | "rareStar"
  | "feature"
  | "rule"
  | "jumponium"
  | "codexFirst"
  | "rareColour"
  | "nsp"
  | "record"
  | "achievement"
  | "cg"
  | "poi"
  | "carrier"
  | "eddn"
  | "other";

/** "off", "default" (the chosen chime sound) or a sound of its own. */
export type ChimeChoice = "off" | "default" | ChimeSound;

export const CHIME_GROUPS: readonly { key: string; label: string }[] = [
  { key: "scans", label: "Your scans" },
  { key: "exobio", label: "Exobiology and phenomena" },
  { key: "progress", label: "Records and progress" },
  { key: "around", label: "Around you" },
  { key: "eddn", label: "EDDN watch" },
  { key: "other", label: "Everything else" },
];

/** Occasions in the order a batch picks its sound by (the first one ringing wins), with the notice ids they take. */
export const CHIME_OCCASIONS: readonly {
  key: ChimeOccasion;
  group: string;
  label: string;
  prefixes: readonly string[];
  on: boolean;
}[] = [
  { key: "record", group: "progress", label: "Personal records", prefixes: ["record:"], on: true },
  { key: "ggg", group: "scans", label: "Green gas giants and K10 anomalies", prefixes: ["ggg:", "ggg-research:", "ggg-d3d11:", "k10:", "photo:"], on: true },
  { key: "rareStar", group: "scans", label: "Rare stars", prefixes: ["rarestar:"], on: true },
  { key: "notable", group: "scans", label: "Notable bodies (Earth-like, water, ammonia, terraformable, Helium)", prefixes: ["notable:"], on: true },
  { key: "rule", group: "scans", label: "Your own rules", prefixes: ["rule:"], on: true },
  { key: "feature", group: "scans", label: "Body features and the void cross", prefixes: ["feature:", "void:"], on: false },
  { key: "jumponium", group: "scans", label: "Laboratory materials", prefixes: ["jumponium:"], on: false },
  { key: "codexFirst", group: "exobio", label: "Codex firsts (nobody logged it in the region)", prefixes: ["codexfirst:"], on: true },
  { key: "rareColour", group: "exobio", label: "Rare colours", prefixes: ["rarecolour:"], on: true },
  { key: "nsp", group: "exobio", label: "Notable stellar phenomena", prefixes: ["nsp:"], on: false },
  { key: "achievement", group: "progress", label: "Achievements", prefixes: ["achievement:"], on: false },
  { key: "cg", group: "progress", label: "Community goals", prefixes: ["cg:"], on: false },
  { key: "poi", group: "around", label: "Points of interest nearby", prefixes: ["poi:"], on: false },
  { key: "carrier", group: "around", label: "Carriers nearby", prefixes: ["carrier:"], on: false },
  { key: "eddn", group: "eddn", label: "Other commanders' finds", prefixes: ["eddn:", "eddn-held:"], on: false },
  { key: "other", group: "other", label: "Any other notice in the mail icon", prefixes: [], on: false },
];

export const DEFAULT_CHIME_FOR: Readonly<Record<ChimeOccasion, ChimeChoice>> = Object.fromEntries(
  CHIME_OCCASIONS.map((o) => [o.key, o.on ? "default" : "off"]),
) as Record<ChimeOccasion, ChimeChoice>;

export const DEFAULT_CHIME_VOLUME = 100;

export const isChimeChoice = (v: unknown): v is ChimeChoice => v === "off" || v === "default" || isChimeSound(v);

/** The occasion a notice rings for, by its id; the test notice has none (it always rings, with the chosen sound). */
export function chimeOccasionOf(id: string): ChimeOccasion | null {
  if (id.startsWith("test:")) return null;
  return CHIME_OCCASIONS.find((o) => o.prefixes.some((p) => id.startsWith(p)))?.key ?? "other";
}

export interface ChimeSettings {
  on: boolean;
  sound: ChimeSound;
  volume: number;
  forOccasion: Partial<Record<ChimeOccasion, ChimeChoice>>;
  /** His own rules' chimes by rule id, those not following "Your own rules" (shared/customBodyRules.ts `sound`). */
  forRule?: Readonly<Record<string, ChimeChoice>>;
}

/**
 * The sound new notices ring with, or null for none: the first of them (in the occasions' order) whose occasion is on.
 * The test notice rings with the chosen sound whenever the chime is on.
 */
export function chimeForNotices(ids: readonly string[], s: ChimeSettings): ChimeSound | null {
  if (!s.on || s.volume <= 0 || !ids.length) return null;
  if (ids.some((id) => id.startsWith("test:"))) return s.sound;
  const occ = new Set(ids.map(chimeOccasionOf));
  for (const o of CHIME_OCCASIONS) {
    if (!occ.has(o.key)) continue;
    const c = s.forOccasion[o.key] ?? DEFAULT_CHIME_FOR[o.key];
    if (o.key === "rule") {
      // A rule's own chime wins over "Your own rules"; one that follows it rings only while that is on.
      const ruleIds = ids.filter((id) => id.startsWith("rule:")).map((id) => id.split(":")[1] ?? "");
      let follows = false;
      for (const r of ruleIds) {
        const own = s.forRule?.[r] ?? "default";
        if (own === "default") follows = true;
        else if (own !== "off") return own;
      }
      if (!follows) continue;
    }
    if (c === "off") continue;
    return c === "default" ? s.sound : c;
  }
  return null;
}
