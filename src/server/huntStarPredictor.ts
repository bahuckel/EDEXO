/**
 * A Stars hunt's count from the star predictor itself, where it covers the boxel (plan-1.4.5.md §4a3; owner 2026-12-04,
 * "Predictor first"). The hunt used to rank every boxel by the region tables (the average of boxels like it): a
 * Wolf-Rayet hunt put Whambeia AA-A h first with "≈77" while the predictor reads its known stars as young (≈0), and
 * Dryoea Flyao AA-A h, ≈206 by the predictor, was outside the top 500.
 *
 * Covered: h boxels (where Wolf-Rayets, O and B stars, Herbig Ae/Be, T Tauri and black holes of mass code h are) whose
 * frame is known, from `data/boxel/h-boxels.bin` (every sector Spansh or EDAstro knows systems of: its base address,
 * known numbers and window verdict) or a Spansh look-up / flown system of the boxel; and a target whose every key the
 * h odds give (shared/stellarTypesTable.ts H_ODDS). Anything else: null, and the hunt keeps the tables.
 *
 * The count: each unlogged number's share of the target (`hStarOdds` by its dice and the boxel's window verdict,
 * times the chance that the number is a system at all: `hYoungGone`), summed over the numbers up to the boxel's expected size (or its
 * highest known number, when that is higher; with 5 or more numbers known, the serial estimate from them,
 * {@link serialBoxelSize}). Numbers
 * known (the file's, a look-up's, the caller's), catalogue numbers and nebulae are left out. Shares are kept per boxel,
 * target and verdict, so a hunt asked again costs a sum.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { hExplored, hStarOdds, hYoungGone, type WindowVerdict } from "../shared/stellarTypes.js";
import { H_ODDS } from "../shared/stellarTypesTable.js";
import { boxelFrameFor, frameInBubble, unpredictedNumbersOf } from "./boxelPositions.js";
import { gapSeenOf, windowVerdictOf } from "./boxelStarsTyped.js";
import { parseHBoxels, type HBoxel } from "./wolfRayetList.js";

/** The keys the h odds can give (no "small", which is no star). */
export const H_PREDICTED_KEYS: ReadonlySet<string> = new Set(
  Object.values(H_ODDS)
    .flatMap((r) => Object.keys(r))
    .filter((k) => k !== "small"),
);

/** The predictor can count this target in an h boxel: every key of it is one the h odds give. */
export function hPredictorCovers(keys: readonly string[]): boolean {
  return keys.length > 0 && keys.every((k) => H_PREDICTED_KEYS.has(k));
}

let fileMemo: { root: string; by: Map<string, HBoxel> } | null = null;

function hBoxelsBySector(root: string): Map<string, HBoxel> {
  if (fileMemo?.root === root) return fileMemo.by;
  const by = new Map<string, HBoxel>();
  try {
    const file = path.join(root, "data", "boxel", "h-boxels.bin");
    if (existsSync(file)) for (const b of parseHBoxels(readFileSync(file)).boxels) by.set(b.sector.toLowerCase(), b);
  } catch {
    /* no file: the tables rank every boxel */
  }
  fileMemo = { root, by };
  return by;
}

/**
 * What `data/boxel/h-boxels.bin` knows of an h boxel ("<Sector> AA-A h"): its highest known number and the numbers
 * known, for the boxel card, so the card and the hunt count over the same numbers (Aunairm AA-A h: highest 687 in the
 * file, while a look-up's pages may stop short). Null for anything else.
 */
export function hFileKnown(root: string, prefix: string): { highest: number; known: number[] } | null {
  const m = /^(.*) AA-A h$/i.exec(prefix.trim());
  const hb = m ? hBoxelsBySector(root).get(m[1]!.toLowerCase()) : undefined;
  if (!hb) return null;
  const known: number[] = [];
  for (let n = 0; n <= hb.highest; n++) if (hb.known[n >> 3]! & (1 << (n & 7))) known.push(n);
  return { highest: hb.highest, known };
}

/** Numbers known from which a boxel's own serial estimate replaces the tables' size (as boxel-ev.json's MIN_K). */
export const SERIAL_FROM_KNOWN = 5;

/**
 * How many systems a boxel holds from the numbers known in it (plan-1.4.5 §4h, 2026-12-04): the serial estimate
 * m + m/k - 1 (m = highest known + 1, k = numbers known), never under m; null under {@link SERIAL_FROM_KNOWN} numbers.
 * Explorers log a boxel's systems by where they are, not by number, so the numbers known are a fair draw: on h boxels
 * Spansh knows nearly whole, 5 random numbers give N within a factor 1.5 for 95 % (the tables' size 63 %), 10 for
 * 100 % (docs/perf/1.4.5/serial_size_check.py). A boxel known to its end (Eor Auscs AA-A h: 111 of 0..111) is not
 * counted on to the region's 256 any more.
 */
export function serialBoxelSize(highest: number, knownCount: number): number | null {
  if (!(highest >= 0) || knownCount < SERIAL_FROM_KNOWN) return null;
  const m = highest + 1;
  return Math.max(m, Math.round(m + m / Math.min(knownCount, m) - 1));
}

/** Per boxel, target and verdict: each number's share if it is a system (minus it on the young path), as far as asked. */
const shares = new Map<string, Float32Array>();
const SHARES_MAX = 50_000;

/** Refresh exomastery and tests: the file and the shares are read again. */
export function clearHuntStarPredictor(): void {
  fileMemo = null;
  shares.clear();
}

export interface HPredictedCount {
  /** The target's expected count among the unlogged numbers 0 .. upTo. */
  count: number;
  /** The window verdict it stood on (null: no known system showed one). */
  verdict: WindowVerdict;
  /** How many unlogged numbers it counted over: the systems left to fly for it. */
  numbers: number;
}

/**
 * The predictor's count of the target in an h boxel ("<Sector> AA-A h"), over numbers 0 .. `upTo`; null where it does
 * not cover the boxel or the target. `known`: numbers already logged (a look-up's, his own); `knownStars`: the main
 * stars a look-up knows (for the boxel's window verdict, else the file's); `nebulae`: numbers that are nebulae.
 */
export function hPredictedCount(
  root: string,
  prefix: string,
  keys: readonly string[],
  upTo: number,
  opts: {
    known?: ReadonlySet<number>;
    knownStars?: ReadonlyMap<number, string>;
    nebulae?: ReadonlySet<number>;
    /**
     * Only the numbers whose share is this or more (owner 2026-12-04: "User sets if he wants to visit whole boxel or
     * only above n% he sets"): the count and the numbers are those he will fly to. 0 or absent: every number.
     */
    minShare?: number;
  } = {},
): HPredictedCount | null {
  if (!hPredictorCovers(keys) || !(upTo >= 0)) return null;
  const m = /^(.*) AA-A h$/i.exec(prefix.trim());
  if (!m) return null;
  const hb = hBoxelsBySector(root).get(m[1]!.toLowerCase()) ?? null;
  const frame = hb ? boxelFrame(hb.base) : boxelFrameFor(prefix);
  // The Bubble: no star predictions (owner 2026-12-04, shared/bubble.ts).
  if (!frame || frame.code !== "h" || frameInBubble(frame)) return null;
  const verdict: WindowVerdict = opts.knownStars?.size ? windowVerdictOf(frame, opts.knownStars) : (hb?.verdict ?? null);
  const gapSeen = opts.knownStars?.size ? gapSeenOf(frame, opts.knownStars) : null;
  // Up to the expected size, or the highest number known when the boxel holds more (Dryoea Flyao AA-A h: highest far
  // past the table's 256), as the card counts; with enough numbers known, the boxel's own serial estimate instead.
  let highest = hb?.highest ?? -1;
  for (const n of opts.known ?? []) if (n > highest) highest = n;
  let knownCount = 0;
  for (let n = 0; n <= highest; n++) if ((hb && n <= hb.highest && hb.known[n >> 3]! & (1 << (n & 7))) || opts.known?.has(n)) knownCount++;
  const serial = serialBoxelSize(highest, knownCount);
  upTo = serial != null ? serial - 1 : Math.max(upTo, highest);
  const key = `${keys.join(",")}|${frame.base}|${verdict}|${gapSeen}`;
  let arr = shares.get(key);
  if (!arr || arr.length <= upTo) {
    const next = new Float32Array(upTo + 1);
    if (arr) next.set(arr);
    for (let n = arr?.length ?? 0; n <= upTo; n++) {
      const h = hStarOdds(frame.base | (BigInt(n) << frame.shift), verdict, gapSeen);
      let s = 0;
      for (const o of h.odds) if (keys.includes(o.key)) s += o.share;
      next[n] = h.young ? -Math.min(1, s) : Math.min(1, s);
    }
    if (shares.size >= SHARES_MAX) shares.clear();
    shares.set(key, (arr = next));
  }
  const skip = unpredictedNumbersOf(frame.base);
  const min = opts.minShare ?? 0;
  const there = 1 - hYoungGone(hExplored(knownCount, highest));
  let count = 0;
  let numbers = 0;
  for (let n = 0; n <= upTo; n++) {
    if (hb && n <= hb.highest && hb.known[n >> 3]! & (1 << (n & 7))) continue;
    if (opts.known?.has(n) || opts.nebulae?.has(n) || skip.has(n)) continue;
    const share = arr[n]! < 0 ? -arr[n]! * there : arr[n]!;
    if (min > 0 && share < min) continue;
    count += share;
    numbers++;
  }
  return { count, verdict, numbers };
}
