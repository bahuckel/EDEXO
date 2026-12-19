/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; docs/plan-1.4.5.md §5c).
 * Re-done 2026-12-06 from the research so far (owner: "include the current research, so I don't take photos of things
 * we already have enough of"): 390 shots of 374 gas giants (docs/plan-1.4.6.md §13-§20, docs/ggg-gates-06122026.md).
 * Each class's look follows its cloud ladder (temperature bands, cracks) with the star's light as a tint; a window is
 * open only where the shots are still few (about 8 wanted per window) or an edge is not pinned. Update the windows and
 * the counts in their `why` as the photos close them.
 */
import { switchSide } from "./gasGiantLook";

/**
 * Off since 2026-12-19 (owner: "since we are using the d3d11 detector for the gas giants, do we still need the photo
 * here alerts?" - no): the owner DLL's palettes (docs/ggg-other-tools-18122026.md) give each giant's colours by cloud
 * temperature straight from the game, without the star's tint, and answered the class II nudge test. With this off no
 * gas giant notice and no "Photo here" banner (server/noticesWiring.ts, routes/ownerRoutes.ts); the windows below stay
 * as they were, for a later question that needs the disc itself (belts, wisps).
 */
export const PHOTO_ALERTS_ON = false;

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
  /**
   * Only under this kind of brightest star (starSide): "hot" = O, B, A0-A3; "cool" = A4 and later, F, G, K, M, T Tauri,
   * brown dwarfs. An unknown or other star (Herbig, white dwarf, neutron star) keeps the window open.
   */
  star?: "hot" | "cool";
}

/**
 * "hot" / "cool" / null for a star class as `${StarType}${Subclass}` (B0, A8, K1, TTS4, AeBe6 ...): the look's own
 * switchSide (shared/gasGiantLook.ts, the side the class III switch was fitted with), "other" as null (review
 * 2026-12-10: the two sorted an A star without a subclass, giant forms and MS / S / C stars differently).
 */
export function starSide(star: string | null | undefined): "hot" | "cool" | null {
  const m = /^([A-Z][A-Za-z_]*?)(\d)?$/.exec((star ?? "").trim());
  if (!m) return null;
  const side = switchSide(m[1], m[2] != null ? Number(m[2]) : null);
  return side === "other" ? null : side;
}

const I = "Sudarsky class I gas giant";
const II = "Sudarsky class II gas giant";
const III = "Sudarsky class III gas giant";
const IV = "Sudarsky class IV gas giant";
const V = "Sudarsky class V gas giant";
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
const rungIV = (c: number, rungs: string, shots: number): PhotoWindow => ({
  cls: IV,
  from: c - 13,
  to: c + 13,
  priority: 1,
  why: `class IV ${c - 12}-${c + 12} K: ${rungs} at ${c} K, ${shots} shots (one each side measures its weight; exactly ${c} K = GGG)`,
});
/*
 * Re-done 2026-12-08 from 929 shots (630 ringless; docs/plan-1.4.6.md §69-§75): about 8 ringless shots wanted per
 * window. Closed then: the class III rung crossings of 700 K (T1 done, §69; the 680 K switch confirmed, §71), class IV
 * 887-925 K (10 shots) and 1,137-1,215 K (12), class I under 36 K (8) and 137-150 K (8), ammonia-based life (34),
 * water-based life 223-250 K (11). Still open: the class III 558-574 K gap (blue and neutral overlap: density or the
 * star? §71), class IV round the 1,400 K crossings and above 1,365 K, class V under 1,500 K, class I 75-80 K and water
 * giants (helium-rich giants closed 2026-12-11). Counts in `why` are ringless shots.
 */
export const PHOTO_WINDOWS: readonly PhotoWindow[] = [
  { cls: "Water giant with life", ...ANY, priority: 1, why: "water giant with life: no shot yet" },
  { cls: "Water giant", ...ANY, priority: 1, why: "water giant: 5 shots (one green water giant known, at 158 K)" },
  // Helium-rich giants closed 2026-12-11 (Fable review, docs/fable-ggg-breakdown-09122026.md §15): they draw at their
  // own temperature, 15 of 15, with 20+ shots now.
  // The class III blue -> neutral switch moves with the star (plan §76): ~574 K under B / A0 stars, by 563 K under A8 and
  // cooler. Wanted: where it sits under a cooler star, and the hot edge.
  {
    cls: III,
    from: 544,
    to: 563,
    priority: 1,
    star: "cool",
    why: "class III 545-562 K under a cooler star (A4 or later): where does it turn from blue to neutral? (under B / A0 stars it stays blue to ~574 K)",
  },
  {
    cls: III,
    from: 572,
    to: 578,
    priority: 1,
    star: "hot",
    why: "class III 573-577 K under a B / early-A star: the hot edge of the blue -> neutral switch (cooler stars turn by 563 K)",
  },

  // Class III wisps come in bands set by the ladder (plan §77 test 4): a rung in the first ~25 K above a crack fits both
  // band edges (rung 4 over 700 K at 582-603 K, rung 3 over 900 K at 681-718 K), but rung 3 over 700 K (611-633 K) shows
  // none. These four ranges settle it.
  { cls: III, from: 602, to: 611, priority: 1, why: "class III 603-610 K: top edge of the 582-603 K wisp band (rung 4 leaves the first 25 K above 700 K)" },
  { cls: III, from: 610, to: 634, priority: 1, why: "class III 611-633 K: rung 3 sits just above 700 K here, yet no wisps so far (always clear?)" },
  { cls: III, from: 645, to: 661, priority: 1, why: "class III 646-660 K: rung 2 just above 700 K; wisps on 2 of 12 so far" },
  { cls: III, from: 717, to: 742, priority: 1, why: "class III 718-741 K: top edge of the 681-718 K wisp band (rung 3 between 24 and 38 K above 900 K)" },
  rungIV(850, "rung 2 crosses the 900 K border", 4),
  rungIV(1250, "rung 4 crosses the 1,400 K border", 4),
  rungIV(1300, "rung 3 crosses the 1,400 K border", 3),
  rungIV(1350, "rung 2 crosses the 1,400 K border", 5),
  { cls: IV, from: 1364, to: 100_000, priority: 1, why: "class IV at 1,365 K and up: 2 shots (rung 1 crosses 1,400 K at 1,400 K; above it, does it look like class V?)" },
  { cls: V, from: 1399, to: 1501, priority: 1, why: "class V under 1,500 K: 3 shots (olive under ~1,440 K, pale above; the only green gate is exactly 1,400 K)" },
  { cls: I, from: 74, to: 81, priority: 2, why: "class I 75-80 K: 6 shots (the ceiling jump: density decides how many layers cross 115 K)" },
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
  // 2026-12-08 (plan §71-§74): the look is a per-body draw, not the body's numbers; what sets the draw is tested by
  // class II that share a seed (same system, one boxel, same-star twins), so every ringless one still counts.
  { cls: II, ...ANY, priority: 3, why: "class II seed research: every ringless one (all the class II of one system together count most)" },
];

/** A boxel whose gas giants' helium is under this tests whether the edges move (his two boxels: 27.5-28.7 %). */
export const LOW_HELIUM_PCT = 26.5;

/**
 * The open window a gas giant falls in (the highest priority first), or null; with the nudge test, also every gas giant
 * in a nudge window (NUDGE_TEST_WINDOWS).
 */
export function photoWindowOf(
  cls: string | null | undefined,
  tempK: number | null | undefined,
  nudgeTest = false,
  star?: string | null,
): PhotoWindow | null {
  if (!cls) return null;
  const side = starSide(star);
  const c = cls.trim().toLowerCase();
  let best: PhotoWindow | null = null;
  // The windows' bounds compare the shown temperature (whole kelvin); the nudge windows the real one.
  const shown = tempK != null ? Math.round(tempK) : null;
  const anyT = (w: PhotoWindow) => w.from === ANY.from && w.to === ANY.to;
  for (const w of PHOTO_WINDOWS) {
    if (w.cls.toLowerCase() !== c) continue;
    if (!anyT(w) && (shown == null || shown <= w.from || shown >= w.to)) continue;
    if (w.star && side && side !== w.star) continue;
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
  scan: { planetClass?: string | null; surfaceTemperature?: number | null; heliumPct?: number | null; ringed?: boolean; star?: string | null },
  nudgeTest = false,
): {
  title: string;
  why: string;
} | null {
  // Ringed: the measuring pipeline skips ringed discs (no 64 samples, no grid), so they add nothing yet (owner
  // 2026-12-08: "if they are not worth it, exclude them"). Comes back if a ring mask is built (plan-1.4.6 §75).
  if (scan.ringed) return null;
  const t = scan.surfaceTemperature != null ? Math.round(scan.surfaceTemperature) : null;
  const w = photoWindowOf(scan.planetClass, scan.surfaceTemperature, nudgeTest, scan.star);
  if (!w || !scan.planetClass) return null;
  const he = scan.heliumPct != null ? ` · He ${scan.heliumPct.toFixed(1)} %` : "";
  const head = w.priority === 1 ? "Photo ★" : w.priority === 3 ? "Class II photo" : "Photo";
  return { title: `${head}: ${shortClassOf(scan.planetClass.trim())}${t != null ? ` ${t} K` : ""}`, why: `${w.why}${he}` };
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
// Emptied 2026-12-08: test T8 is done (76 bodies shot twice; belts and patches are fixed per body, the disc grid matches
// repeat shots at r 0.98, plan-1.4.6 §66 / §74). The mechanism stays for a future repeat test.
export const REPEAT_SHOTS: readonly RepeatShot[] = [];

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
