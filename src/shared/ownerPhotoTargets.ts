/**
 * Gas giants worth a System map photo (owner 2026-12-05: "build the photo list, only my exe"; docs/plan-1.4.5.md §5c).
 * His shots so far (56, two boxels) show each gas giant class's look set by its temperature in sharp bands; what is
 * still open is where some bands end, the classes nobody has shot, and whether a boxel's helium moves the edges. A
 * gas giant whose class and temperature fall in an open window is worth a shot; one in the middle of a known band is
 * not. Update the windows as the photos close them.
 */

export interface PhotoWindow {
  /** The journal's PlanetClass. */
  cls: string;
  /**
   * Surface temperature window, K, both ends EXCLUSIVE: an edge window's ends are the temperatures of the shots that
   * bound it, so a body he already shot there is not listed again.
   */
  from: number;
  to: number;
  /** 1: nothing shot of it yet; 2: an edge between two looks still open; 3: the nudge test (every class II). */
  priority: 1 | 2 | 3;
  why: string;
}

const I = "Sudarsky class I gas giant";
const II = "Sudarsky class II gas giant";
const III = "Sudarsky class III gas giant";
const IV = "Sudarsky class IV gas giant";
const V = "Sudarsky class V gas giant";
const ANY = { from: -1, to: 100_000 };

/** The open windows (2026-12-05, after shots 0040-0163: the bounds are shot temperatures, K). */
export const PHOTO_WINDOWS: readonly PhotoWindow[] = [
  { cls: I, ...ANY, priority: 1, why: "class I: no shot yet" },
  { cls: V, ...ANY, priority: 1, why: "class V: no shot yet" },
  { cls: "Helium rich gas giant", ...ANY, priority: 1, why: "helium-rich: no shot yet" },
  { cls: "Helium gas giant", ...ANY, priority: 1, why: "helium gas giant: no shot yet" },
  { cls: "Water giant", ...ANY, priority: 1, why: "water giant: no shot yet" },
  { cls: "Water giant with life", ...ANY, priority: 1, why: "water giant with life: no shot yet" },
  { cls: "Gas giant with water based life", ...ANY, priority: 1, why: "water-based life: no shot yet (a link to green?)" },
  { cls: "Gas giant with ammonia based life", ...ANY, priority: 1, why: "ammonia-based life: no shot yet (a link to green?)" },
  { cls: II, from: -1, to: 174, priority: 2, why: "the class I / II edge (no class II under 174 K shot)" },
  { cls: II, from: 228, to: 320, priority: 2, why: "the class II / III edge (between 228 and 265 K)" },
  { cls: III, from: 240, to: 265, priority: 2, why: "the class II / III edge (between 228 and 265 K)" },
  { cls: III, from: 580, to: 603, priority: 2, why: "blue → grey edge (between 580 and 603 K)" },
  { cls: III, from: 641, to: 685, priority: 2, why: "pale → dark maroon edge (between 641 and 685 K)" },
  { cls: IV, from: 1191, to: 1230, priority: 2, why: "dark maroon → banded edge (between 1,191 and 1,230 K)" },
  { cls: IV, from: 1230, to: 1341, priority: 2, why: "banded → pale edge (between 1,230 and 1,341 K)" },
  { cls: IV, from: 1341, to: 100_000, priority: 2, why: "class IV above 1,341 K: no shot yet" },
];

/**
 * The nudge test (owner 2026-12-05: "yes build the nudge test mode"; docs/plan-1.4.5.md §5c). Every class II is
 * nudged: its ladder starts from a hidden draw in 250 - 280 K, not its own temperature, and the 270 K crack sits inside
 * that range, so if a photo can tell a draw below 270 from one above (about 2 : 1), class II shots read one bit of the
 * draw each. Step 1: two looks among one boxel's class II, or one only (then photos cannot see the draw). Step 2:
 * about 8 per boxel in 3 - 4 boxels: all alike within a boxel = the draw is tied to the boxel; mixed = per planet.
 * With the test on, every class II he scans is worth a shot, whatever its temperature.
 */
export const NUDGE_TEST_WINDOW: PhotoWindow = {
  cls: II,
  ...ANY,
  priority: 3,
  why: "nudge test: class II (draw 250 - 280 K, below or above 270?)",
};

/** A boxel whose gas giants' helium is under this tests whether the edges move (his two boxels: 27.5-28.7 %). */
export const LOW_HELIUM_PCT = 26.5;

/** The open window a gas giant falls in (the highest priority first), or null; with the nudge test, every class II. */
export function photoWindowOf(cls: string | null | undefined, tempK: number | null | undefined, nudgeTest = false): PhotoWindow | null {
  if (!cls) return null;
  const c = cls.trim().toLowerCase();
  let best: PhotoWindow | null = null;
  for (const w of PHOTO_WINDOWS) {
    if (w.cls.toLowerCase() !== c) continue;
    if (w.priority === 2 && (tempK == null || tempK <= w.from || tempK >= w.to)) continue;
    if (!best || w.priority < best.priority) best = w;
  }
  if (!best && nudgeTest && c === II.toLowerCase()) return NUDGE_TEST_WINDOW;
  return best;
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
  const w = photoWindowOf(scan.planetClass, t, nudgeTest);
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
  /** The nudge test is on (every class II listed). */
  nudgeTest: boolean;
  /** Class II gas giants he scanned there (the nudge test's sample). */
  classII: number;
  rows: PhotoTargetRow[];
}
