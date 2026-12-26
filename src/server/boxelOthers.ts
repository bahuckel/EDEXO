/**
 * What other commanders' stars say of a boxel, for its star predictions (server/boxelStars.ts) where the commander's own
 * scans do not: its temperature factor (its metallicity, data/boxel/boxel-metal.bin or the downloaded full file), the
 * ages of its scanned systems (`boxel-neutron-facts.bin`, there once the neutron stars are downloaded), and the types of
 * its known main stars (a Spansh look-up, the galaxy index, plotted routes). His own scans always come first.
 */
import type { BoxelFrame } from "../shared/stellarPlacement.js";
import type { BoxelMetal } from "../shared/metallicity.js";
import type { MassCode } from "../shared/boxelAdvice.js";
import { ageReading, boxelAgeWindowFrom, boxelAgeWindows, windowKindAt, type AgeReading, type AgeWindow, type AgeWindows } from "../shared/stellarClass.js";
import { eLivingShare, livingOddsByAge, livingOddsByStar, windowKindOfLiving } from "../shared/stellarLiving.js";
import { typeReading, windowByTypes, windowsByTypes, type TypeReading } from "../shared/stellarNeighbours.js";
import { SHARPENED_CODES } from "../shared/stellarScoop.js";

/** The files, set by server/routes/boxelRoutes.ts; null (tests, a build without them): own scans and types only. */
export interface BoxelOthersSource {
  /** A boxel's temperature factor (`base`: its system 0's address); null when the file does not know it. */
  factor(code: MassCode, base: number): BoxelMetal | null;
  /** The journal ages of the boxel's scanned systems. */
  ages(base: bigint): readonly { n: number; age: number }[];
}
let source: BoxelOthersSource | null = null;
export function setBoxelOthersSource(to: BoxelOthersSource | null): void {
  source = to;
}

export interface BoxelOthers {
  factor: BoxelMetal | null;
  ages: { n: number; reading: AgeReading }[];
  types: { n: number; reading: TypeReading }[];
  /** Mass code e: what each known main star says of the boxel being a living one (shared/stellarLiving.ts). */
  living?: { n: number; odds: number }[];
}

/** Mass codes whose age window says what a star is by now. */
const AGED: ReadonlySet<MassCode> = new Set(["d", "e"]);

/** `known`: system number → its main star as anyone recorded it. */
export function boxelOthers(frame: BoxelFrame, known: ReadonlyMap<number, string>): BoxelOthers {
  const addressOf = (n: number) => frame.base | (BigInt(n) << frame.shift);
  const out: BoxelOthers = { factor: null, ages: [], types: [] };
  if (SHARPENED_CODES.includes(frame.code)) out.factor = source?.factor(frame.code, Number(frame.base)) ?? null;
  if (!AGED.has(frame.code)) return out;
  for (const { n, age } of source?.ages(frame.base) ?? []) {
    const reading = ageReading(addressOf(n), age);
    if (reading) out.ages.push({ n, reading });
  }
  for (const [n, star] of known) {
    const reading = typeReading(addressOf(n), frame.code, star);
    if (reading) out.types.push({ n, reading });
    const odds = frame.code === "e" ? livingOddsByStar(addressOf(n), star) : null;
    if (odds != null) (out.living ??= []).push({ n, odds });
  }
  return out;
}

/** The file keeps a factor in steps of 0.0003: this near, a lone witness of it is the same star. */
const SAME_STAR = 0.0002;
/**
 * The same without system `n`, which a self-check judges: its age, its type, and a factor that was read off this one
 * star (`ratio`: its own real temperature over the predicted one).
 */
export function othersWithout(o: BoxelOthers, n: number, ratio: number | null): BoxelOthers {
  const own = o.factor?.witnesses === 1 && ratio != null && Math.abs(o.factor.factor - ratio) <= SAME_STAR;
  return {
    factor: own ? null : o.factor,
    ages: o.ages.filter((x) => x.n !== n),
    types: o.types.filter((x) => x.n !== n),
    ...(o.living ? { living: o.living.filter((x) => x.n !== n) } : {}),
  };
}

/** What one of his own scans says of its boxel's age: its age, its star's type, and (mass code e) living or dead. */
export interface OwnAge {
  n: number;
  reading: AgeReading | null;
  type: TypeReading | null;
  living?: number | null;
}
export interface BoxelWindow {
  /** The settled window; null while it is not. */
  window: AgeWindow | null;
  /** With none settled: the windows the boxel's height and everything known leave; null where nothing tells. */
  windows: AgeWindows | null;
  /** It stands on more than his own ages: on others', or on the types of the boxel's stars. */
  agedBy?: "ages" | "types";
  /** Mass code e: the chance that the boxel is a living one (shared/stellarLiving.ts). */
  living?: number;
}

/** Mass code e: the chance that the boxel is a living one, each system counting once: by its age, else by its star. */
function livingOf(centreY: number, own: readonly OwnAge[], others: BoxelOthers): number {
  const by = new Map<number, number>();
  for (const { n, odds } of others.living ?? []) by.set(n, odds);
  for (const { n, reading } of others.ages) by.set(n, livingOddsByAge(reading));
  for (const { n, reading, living } of own) {
    if (reading) by.set(n, livingOddsByAge(reading));
    else if (living != null) by.set(n, living);
  }
  return eLivingShare(centreY, [...by.values()]);
}

/**
 * The boxel's age window: from his readings with others' to them, from his alone where theirs do not fit; then what the
 * types of its stars, his and others', leave of it. Where no window fits his readings (one cut short), its height's
 * windows with the types alone.
 */
export function boxelWindow(code: MassCode, centreY: number, own: readonly OwnAge[], others: BoxelOthers): BoxelWindow {
  const mine = own.flatMap((e) => (e.reading ? [e.reading] : []));
  const theirs = others.ages.filter((o) => !own.some((e) => e.n === o.n && e.reading)).map((o) => o.reading);
  const types = [
    ...own.flatMap((e) => (e.type ? [e.type] : [])),
    ...others.types.filter((o) => !own.some((e) => e.n === o.n)).map((o) => o.reading),
  ];
  // Mass code e: a high boxel's kind of window goes by what is known of it, not by its height alone.
  const living = code === "e" ? livingOf(centreY, own, others) : undefined;
  const kind = living != null ? windowKindOfLiving(living) : undefined;
  const alive = living != null ? { living } : {};
  const read = (readings: readonly AgeReading[], agedBy?: "ages"): BoxelWindow | null => {
    const window = boxelAgeWindowFrom(code, readings);
    if (window) return { window: windowByTypes(window, types), windows: null, agedBy, ...alive };
    // No settled window: the boxel's height says which kind it is, and one scan is then enough for its base.
    const open = boxelAgeWindows(code, centreY, readings, kind);
    // A living boxel up where most are dead: its age is told by its other stars, not by its height.
    const told = open && !open.fromScans && open.kind !== windowKindAt(centreY) ? { ...open, fromScans: true, fromTypes: true as const } : open;
    const windows = told && windowsByTypes(told, types);
    return windows && { window: null, windows, agedBy: windows.fromTypes ? "types" : agedBy, ...alive };
  };
  return (
    (theirs.length ? read([...mine, ...theirs], "ages") : null) ??
    read(mine) ??
    (types.length || code === "e" ? read([]) : null) ?? { window: null, windows: null, ...alive }
  );
}
