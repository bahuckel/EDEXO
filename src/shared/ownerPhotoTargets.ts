/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; docs/plan-1.4.5.md §5c).
 * Re-done 2026-12-06 from the research so far (owner: "include the current research, so I don't take photos of things
 * we already have enough of"): 390 shots of 374 gas giants (docs/plan-1.4.6.md §13-§20, docs/ggg-gates-06122026.md).
 * Each class's look follows its cloud ladder (temperature bands, cracks) with the star's light as a tint; a window is
 * open only where the shots are still few (about 8 wanted per window) or an edge is not pinned. Update the windows and
 * the counts in their `why` as the photos close them.
 */

export interface PhotoWindow {
  /** The journal's PlanetClass. */
  cls: string;
  /**
   * Surface temperature window, K, both ends EXCLUSIVE, compared with the shown (whole-kelvin) temperature; a window
   * from -1 to 100,000 takes any temperature, even none.
   */
  from: number;
  to: number;
  /** 1: none or almost none shot yet; 2: few shots or an edge still open; 3: the nudge test (class II research). */
  priority: 1 | 2 | 3;
  why: string;
}

const I = "Sudarsky class I gas giant";
const II = "Sudarsky class II gas giant";
const III = "Sudarsky class III gas giant";
const IV = "Sudarsky class IV gas giant";
const V = "Sudarsky class V gas giant";
const AMMONIA = "Gas giant with ammonia based life";
const ANY = { from: -1, to: 100_000 };

/**
 * The open windows (2026-12-07, docs/photo-list-ladder-tests-07122026.md). Each class's rungs cross a crack (a colour
 * border) at fixed temperatures; a body just below and one just above each crossing measure how much that rung colours
 * the disc (docs/plan-1.4.6.md §56), and exactly on one is a GGG. Class III from 490 K: rung k + 1 crosses 700 K at
 * 700 - 30k (520 ... 700 K); class IV: 900 K at 850 / 900 K and 1,400 K at 1,150 ... 1,400 K. Closed, enough shots:
 * class I 36-75 K and 81-136 K, class III away from the 700 K crossings, class IV 864-886 K, 927-1,136 K and between
 * the 1,150-1,350 K crossings, class V from 1,500 K, water-based life under 223 K. Left out (owner 2026-12-07): helium gas giants, which look like the
 * ordinary class of their temperature (52 Herculis shots), and only 18 are known.
 */
const rungIII = (k: number): PhotoWindow => {
  const c = 700 - 30 * k;
  return { cls: III, from: c - 7, to: c + 7, priority: 1, why: `class III ${c - 6}-${c + 6} K: rung ${k + 1} crosses the 700 K border at ${c} K (one each side measures its weight; exactly ${c} K = GGG)` };
};
const rungIV = (c: number, rungs: string): PhotoWindow => ({
  cls: IV,
  from: c - 13,
  to: c + 13,
  priority: 1,
  why: `class IV ${c - 12}-${c + 12} K: ${rungs} at ${c} K (one each side measures its weight; exactly ${c} K = GGG)`,
});
export const PHOTO_WINDOWS: readonly PhotoWindow[] = [
  { cls: "Water giant with life", ...ANY, priority: 1, why: "water giant with life: no shot yet" },
  { cls: "Water giant", ...ANY, priority: 1, why: "water giant: 3 shots (one green water giant known, at 158 K)" },
  { cls: "Helium rich gas giant", ...ANY, priority: 1, why: "helium-rich: 3 shots (they cross 23 green gates; none found yet)" },
  ...[6, 5, 4, 3, 2, 1, 0].map(rungIII),
  rungIV(850, "rung 2 crosses the 900 K border"),
  { cls: IV, from: 886, to: 926, priority: 1, why: "class IV 887-925 K: rung 1 crosses the 900 K border at 900 K, then the violet → dark red edge (exactly 900 K = GGG)" },
  { cls: IV, from: 1136, to: 1216, priority: 1, why: "class IV 1,137-1,215 K: rungs 6 / 5 cross the 1,400 K border at 1,150 / 1,200 K (one each side measures their weight; exactly on one = GGG)" },
  rungIV(1250, "rung 4 crosses the 1,400 K border"),
  rungIV(1300, "rung 3 crosses the 1,400 K border"),
  rungIV(1350, "rung 2 crosses the 1,400 K border"),
  { cls: IV, from: 1364, to: 100_000, priority: 1, why: "class IV at 1,365 K and up: 1 shot (rung 1 crosses 1,400 K at 1,400 K; above it, does it look like class V?)" },
  { cls: V, from: 1399, to: 1501, priority: 1, why: "class V under 1,500 K: 6 shots (olive under ~1,440 K, pale above; the only green gate is exactly 1,400 K)" },
  { cls: I, from: -1, to: 36, priority: 2, why: "class I under 36 K: cream to 27 K, blue from 29 K, one blue at 22 K (where does it turn, and was 22 K odd?)" },
  { cls: I, from: 74, to: 81, priority: 2, why: "class I 75-80 K: 4 shots (the ceiling jump: density decides how many layers cross 115 K)" },
  { cls: I, from: 136, to: 151, priority: 2, why: "class I 137-150 K: 4 shots (brown with storms → pale, next to class II)" },
  { cls: AMMONIA, ...ANY, priority: 2, why: "ammonia-based life: 9 shots" },
  { cls: "Gas giant with water based life", from: 222, to: 251, priority: 2, why: "water-based life 223-250 K: 3 shots (brown → pale edge)" },
];

/**
 * The nudge test (owner 2026-12-05: "yes build the nudge test mode"). Every class II is 150-249.9997 K, so every one
 * is always nudged: its ladder starts from a hidden 250-280 K draw, green only on 270.000 or 258.333 K
 * (docs/ggg-gates-06122026.md §5). Two cases a photo might tell apart: the draw under 270 K (lowest layer in the
 * 210-270 K band, about 2 in 3) or over it (1 in 3); the star's tint hides it unless the stars match, so class II under
 * one star type (single-star K systems: docs/photo-list-classII-K-06122026.md) count most. Owner 2026-12-06: "I want
 * Class II solved, even if it takes a lot of photos" — every class II stays a target. Closed 2026-12-06, enough shots:
 * class III under 365 K (22) and 365-415 K (14), class I 80-100 K (15) and 100-122 K (10); ammonia life has its own
 * window above. Ranges [from, to) in K, the real temperature.
 */
export const NUDGE_TEST_WINDOWS: readonly PhotoWindow[] = [
  { cls: II, ...ANY, priority: 3, why: "class II research: every one (draw under 270 K or over it? pink / green spots near the equator or storms: extra shots)" },
];

/** A boxel whose gas giants' helium is under this tests whether the edges move (his two boxels: 27.5-28.7 %). */
export const LOW_HELIUM_PCT = 26.5;

/**
 * The open window a gas giant falls in (the highest priority first), or null; with the nudge test, also every gas giant
 * in a nudge window (NUDGE_TEST_WINDOWS).
 */
export function photoWindowOf(cls: string | null | undefined, tempK: number | null | undefined, nudgeTest = false): PhotoWindow | null {
  if (!cls) return null;
  const c = cls.trim().toLowerCase();
  let best: PhotoWindow | null = null;
  // The windows' bounds compare the shown temperature (whole kelvin); the nudge windows the real one.
  const shown = tempK != null ? Math.round(tempK) : null;
  const anyT = (w: PhotoWindow) => w.from === ANY.from && w.to === ANY.to;
  for (const w of PHOTO_WINDOWS) {
    if (w.cls.toLowerCase() !== c) continue;
    if (!anyT(w) && (shown == null || shown <= w.from || shown >= w.to)) continue;
    if (!best || w.priority < best.priority) best = w;
  }
  if (best || !nudgeTest) return best;
  for (const w of NUDGE_TEST_WINDOWS) {
    if (w.cls.toLowerCase() !== c) continue;
    if (!anyT(w) && (tempK == null || tempK < w.from || tempK >= w.to)) continue;
    return w;
  }
  return null;
}

const shortClassOf = (c: string) => c.replace(/^Sudarsky class (\w+) gas giant$/i, "Class $1").replace(/ gas giant$/i, "");

/**
 * The notice for a gas giant just scanned that falls in an open window (owner 2026-12-05: "a in-system notification on
 * the main screen if I scan a gas giant that I need to take a photo of"), or null.
 */
export function photoNoticeOf(
  scan: { planetClass?: string | null; surfaceTemperature?: number | null; heliumPct?: number | null; ringed?: boolean },
  nudgeTest = false,
): {
  title: string;
  why: string;
} | null {
  const t = scan.surfaceTemperature != null ? Math.round(scan.surfaceTemperature) : null;
  const w = photoWindowOf(scan.planetClass, scan.surfaceTemperature, nudgeTest);
  if (!w || !scan.planetClass) return null;
  const he = scan.heliumPct != null ? ` · He ${scan.heliumPct.toFixed(1)} %` : "";
  // The colour samples skip what rings cover, so a ringless body of the same window counts more (plan-1.4.6 §55).
  const ring = scan.ringed ? " · ringed (a ringless one counts more)" : "";
  const head = w.priority === 1 ? "Photo ★" : w.priority === 3 ? "Nudge test photo" : "Photo";
  return { title: `${head}: ${shortClassOf(scan.planetClass.trim())}${t != null ? ` ${t} K` : ""}`, why: `${w.why}${he}${ring}` };
}

/**
 * Repeat shots (docs/photo-list-ladder-tests-07122026.md T8; Fable review §10.4 A1): ten strongly banded giants he
 * already shot. Same belts in a second shot = the pattern is the body's own and can be decoded; different = drawn fresh,
 * only its statistics can match. Remove a body once its second shot is in.
 */
export interface RepeatShot {
  system: string;
  body: string;
  /** His earlier screenshot's number. */
  earlier: string;
}
export const REPEAT_SHOTS: readonly RepeatShot[] = [
  { system: "Eorgh Prou PZ-G b53-0", body: "Eorgh Prou PZ-G b53-0 3", earlier: "0731" },
  { system: "Eol Prou QO-R e4-1190", body: "Eol Prou QO-R e4-1190 11", earlier: "0691" },
  { system: "Flyai Flyuae VO-A c0", body: "Flyai Flyuae VO-A c0 3", earlier: "0694" },
  { system: "Dryi Aoc NO-Q e5-123", body: "Dryi Aoc NO-Q e5-123 2", earlier: "0148" },
  { system: "Dryi Aoc NO-Q e5-92", body: "Dryi Aoc NO-Q e5-92 5", earlier: "0225" },
  { system: "Dryi Aoc NO-Q e5-155", body: "Dryi Aoc NO-Q e5-155 12", earlier: "0195" },
  { system: "Dryi Aoc NO-Q e5-140", body: "Dryi Aoc NO-Q e5-140 11", earlier: "0139" },
  { system: "Sifi VP-O d6-10", body: "Sifi VP-O d6-10 AB 5", earlier: "0689" },
  { system: "Eorgh Prou LX-U f2-2130", body: "Eorgh Prou LX-U f2-2130 8", earlier: "0241" },
  { system: "Weqea PX-U e2-5", body: "Weqea PX-U e2-5 3 a", earlier: "0359" },
];

const repeatWhy = (r: RepeatShot) => `repeat shot, same framing as shot ${r.earlier}: same belts as before, or new ones?`;

/** The repeat-shot window of a body (priority 1), or null. */
export function repeatShotOf(body: string | null | undefined): PhotoWindow | null {
  const b = body?.trim().toLowerCase();
  const r = b ? REPEAT_SHOTS.find((x) => x.body.toLowerCase() === b) : undefined;
  return r ? { cls: "", ...ANY, priority: 1, why: repeatWhy(r) } : null;
}

/** The repeat shots waiting in a system he just arrived in (an arrival notice: its bodies are scanned already). */
export function repeatShotsIn(system: string | null | undefined): { body: string; why: string }[] {
  const s = system?.trim().toLowerCase();
  return s ? REPEAT_SHOTS.filter((x) => x.system.toLowerCase() === s).map((x) => ({ body: x.body, why: repeatWhy(x) })) : [];
}

export interface PhotoTargetRow {
  system: string;
  body: string;
  cls: string;
  tempK: number | null;
  heliumPct: number | null;
  distLs: number | null;
  priority: 1 | 2 | 3;
  why: string;
  /** In the system he is in now. */
  here: boolean;
  /** Screenshots he took in this system (the journal names the system, not the body shot). */
  shots: number;
}

export interface PhotoTargetsReport {
  ok: true;
  /** The boxel looked at (his current system's), or null when the system is not a procedural one. */
  boxel: string | null;
  system: string | null;
  /** The boxel's gas giant helium (mean of each system's lowest), when he scanned any. */
  boxelHelium: number | null;
  lowHelium: boolean;
  /** Gas giants he scanned there, all classes. */
  gasGiants: number;
  /** The nudge test is on (every gas giant in a nudge range listed). */
  nudgeTest: boolean;
  /** Class II gas giants he scanned there (the nudge test's sample). */
  classII: number;
  rows: PhotoTargetRow[];
}
