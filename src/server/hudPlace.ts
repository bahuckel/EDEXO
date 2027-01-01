/**
 * Where the ship or SRV is by the numbers on the game's HUD, for the radar: Status.json has the exact place, but the game
 * writes it only every second or more while it moves. The HUD's coordinates are rounded (four decimals, a few metres),
 * so they stand in only once they are clearly somewhere else than the last place known; standing still the exact one
 * stays. Samples and scans never use it.
 */
import { greatCircleDistanceMeters, type FootTravelFix } from "./footTravelStatus.js";

export interface HudPlace {
  latDeg: number | null;
  lonDeg: number | null;
  altitudeM: number | null;
  headingDeg: number | null;
}
interface Kept {
  /** Status.json's fix as it last changed, and when. */
  exact: FootTravelFix | null;
  exactMs: number;
  place: { latDeg: number; lonDeg: number } | null;
  /** When the place was last read, or written by Status.json; and one read since that is too far from it, not yet sure. */
  sureMs: number;
  unsure: { latDeg: number; lonDeg: number; atMs: number } | null;
  altitudeM: number | null;
  heading: number | null;
  atMs: number;
}
type Store = { exoOrganicLastFix: FootTravelFix | null };
const keptOf = new WeakMap<object, Kept>();

/** What the HUD said counts for this long. */
const FRESH_MS = 1500;
/** Degrees: one and a half of the HUD's last decimal. */
const CLEARLY = 0.00015;
/** Near the ground nothing is faster than this (metres a second); higher up, about its height in a second. */
const FASTEST = 1500;
/** What the two clocks and the rounding may be apart: so much time more to get somewhere, and so many degrees. */
const LEEWAY_MS = 100;
const LEEWAY_DEG = 0.0003;

function of(store: Store): Kept {
  let k = keptOf.get(store);
  if (!k) keptOf.set(store, (k = { exact: null, exactMs: 0, place: null, sureMs: 0, unsure: null, altitudeM: null, heading: null, atMs: 0 }));
  return k;
}

/** Degrees between two headings. */
const apart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

const sameFix = (a: FootTravelFix, b: FootTravelFix) =>
  a.latDeg === b.latDeg && a.lonDeg === b.lonDeg && a.headingDeg === b.headingDeg && a.altitudeM === b.altitudeM && a.bodyName === b.bodyName;

/** Status.json's fix, on every read of it: written anew, it counts again until the HUD says otherwise. */
export function noteExactFix(store: Store, fix: FootTravelFix | null, nowMs: number): void {
  const k = of(store);
  if (fix && k.exact && sameFix(fix, k.exact)) return;
  k.exact = fix ? { ...fix } : null;
  k.exactMs = nowMs;
  k.place = null;
  k.sureMs = nowMs;
  k.unsure = null;
  k.altitudeM = null;
  k.heading = null;
}

/** The HUD's numbers as they were at `atMs`. True when the radar changes with them. */
export function setHudPlace(store: Store, p: HudPlace, atMs: number): boolean {
  const k = of(store);
  const exact = k.exact;
  if (!exact || exact.altitudeM == null || atMs < k.exactMs) return false;
  let moved = false;
  if (p.headingDeg != null) {
    const was = k.heading ?? exact.headingDeg;
    moved = was == null || apart(p.headingDeg, was) >= 0.1;
    k.heading = p.headingDeg;
    k.atMs = atMs;
  }
  if (p.latDeg != null && p.lonDeg != null) {
    const from = k.place ?? exact;
    const far = greatCircleDistanceMeters(exact.latDeg, exact.lonDeg, p.latDeg, p.lonDeg, exact.planetRadiusM);
    const fast = Math.max(FASTEST, exact.altitudeM, p.altitudeM ?? 0);
    const most = (fast * (atMs - k.exactMs + 1000)) / 1000;
    // Further on than it can be since it was last read: one misread digit, until the next picture says the same.
    const inReach = (a: { latDeg: number; lonDeg: number }, sinceMs: number) =>
      greatCircleDistanceMeters(a.latDeg, a.lonDeg, p.latDeg!, p.lonDeg!, exact.planetRadiusM) <=
      (fast * (atMs - sinceMs + LEEWAY_MS)) / 1000 + (LEEWAY_DEG * Math.PI * exact.planetRadiusM) / 180;
    if (!inReach(from, k.sureMs) && !(k.unsure && inReach(k.unsure, k.unsure.atMs))) {
      k.unsure = { latDeg: p.latDeg, lonDeg: p.lonDeg, atMs };
      return moved;
    }
    k.unsure = null;
    k.sureMs = atMs;
    if ((Math.abs(p.latDeg - from.latDeg) >= CLEARLY || apart(p.lonDeg, from.lonDeg) >= CLEARLY) && far <= most) {
      k.place = { latDeg: p.latDeg, lonDeg: p.lonDeg };
      if (p.altitudeM != null) k.altitudeM = p.altitudeM;
      moved = true;
    }
    if (far <= most) k.atMs = atMs;
  }
  return moved;
}

/** The fix the radar is drawn from: Status.json's, moved on by what the HUD said since. */
export function radarFix(store: Store, nowMs = Date.now()): FootTravelFix | null {
  const fix = store.exoOrganicLastFix;
  const k = keptOf.get(store);
  if (!fix || !k?.exact || !sameFix(fix, k.exact) || nowMs - k.atMs > FRESH_MS || (!k.place && k.heading == null)) return fix;
  return { ...fix, ...(k.place ?? {}), altitudeM: k.altitudeM ?? fix.altitudeM, headingDeg: k.heading ?? fix.headingDeg };
}
