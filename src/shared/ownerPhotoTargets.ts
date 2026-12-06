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
const IV = "Sudarsky class IV gas giant";
const V = "Sudarsky class V gas giant";
const AMMONIA = "Gas giant with ammonia based life";
const ANY = { from: -1, to: 100_000 };

/**
 * The open windows (2026-12-06, after shots up to 0495). Closed, enough shots: class I 27-75 K and 80-137 K, class III
 * everywhere (blue, the 585 / 610 / 685 K edges, the 650-685 K warm / lavender split = the star), class IV 800-900 K and
 * 925-1,160 K and 1,215-1,365 K, class V from 1,500 K, water-based life under 223 K.
 */
export const PHOTO_WINDOWS: readonly PhotoWindow[] = [
  { cls: "Helium gas giant", ...ANY, priority: 1, why: "helium gas giant: no shot yet (18 known in the galaxy)" },
  { cls: "Water giant with life", ...ANY, priority: 1, why: "water giant with life: no shot yet" },
  { cls: "Water giant", ...ANY, priority: 1, why: "water giant: 3 shots (one green water giant known, at 158 K)" },
  { cls: "Helium rich gas giant", ...ANY, priority: 1, why: "helium-rich: 3 shots (they cross 23 green gates; none found yet)" },
  { cls: IV, from: 1364, to: 100_000, priority: 1, why: "class IV at 1,365 K and up: 1 shot (every layer above 1,400 K: does it look like class V?)" },
  { cls: V, from: 1399, to: 1501, priority: 1, why: "class V under 1,500 K: 6 shots (olive under ~1,440 K, pale above; the only green gate is exactly 1,400 K)" },
  { cls: I, from: -1, to: 27, priority: 2, why: "class I under 27 K: 4 shots (pale tan → lavender)" },
  { cls: I, from: 74, to: 81, priority: 2, why: "class I 75-80 K: 4 shots (the ceiling jump: density decides how many layers cross 115 K)" },
  { cls: I, from: 136, to: 151, priority: 2, why: "class I 137-150 K: 4 shots (brown with storms → pale, next to class II)" },
  { cls: AMMONIA, ...ANY, priority: 2, why: "ammonia-based life: 9 shots" },
  { cls: IV, from: 899, to: 926, priority: 2, why: "class IV 900-925 K: 1 shot (violet → dark red edge; 850 / 900 K are green gates)" },
  { cls: IV, from: 1159, to: 1216, priority: 2, why: "class IV 1,160-1,215 K: 4 shots (dark red → violet-grey → lavender edges)" },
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
  scan: { planetClass?: string | null; surfaceTemperature?: number | null; heliumPct?: number | null },
  nudgeTest = false,
): {
  title: string;
  why: string;
} | null {
  const t = scan.surfaceTemperature != null ? Math.round(scan.surfaceTemperature) : null;
  const w = photoWindowOf(scan.planetClass, scan.surfaceTemperature, nudgeTest);
  if (!w || !scan.planetClass) return null;
  const he = scan.heliumPct != null ? ` · He ${scan.heliumPct.toFixed(1)} %` : "";
  const head = w.priority === 1 ? "Photo ★" : w.priority === 3 ? "Nudge test photo" : "Photo";
  return { title: `${head}: ${shortClassOf(scan.planetClass.trim())}${t != null ? ` ${t} K` : ""}`, why: `${w.why}${he}` };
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
