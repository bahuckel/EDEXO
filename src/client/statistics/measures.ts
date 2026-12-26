/** What Statistics can count over time, and how each reads. */
import { fmtCrTick, fmtLy, fmtPct } from "@shared/format";
import { MIN_RATE_HOURS, type BucketUnit, type CountKey, type StatsBucket, type StatsSlice } from "@shared/statisticsWindows";

export type Measure = CountKey | "credits" | "hours";

export const whole = (v: number): string => Math.round(v).toLocaleString("en-US");

export function fmtHours(h: number): string {
  if (h > 0 && h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  return h < 100 ? `${h.toFixed(1).replace(/\.0$/, "")} h` : `${whole(h)} h`;
}

export interface MeasureInfo {
  key: Measure;
  label: string;
  /** What it counts, for the card's tooltip. */
  help: string;
  fmt: (v: number) => string;
}

export const MEASURES: readonly MeasureInfo[] = [
  { key: "bodies", label: "Bodies scanned", help: "Stars, planets and moons, each once however often you scanned it. Belts are not counted.", fmt: whole },
  { key: "firsts", label: "First discoveries", help: "Bodies nobody had scanned before you.", fmt: whole },
  { key: "mapped", label: "Bodies mapped", help: "Mapped with the detailed surface scanner.", fmt: whole },
  { key: "exobio", label: "Exobiology finished", help: "Plants sampled three times.", fmt: whole },
  { key: "footfalls", label: "First footfalls", help: "Bodies you scanned and then were the first to walk on.", fmt: whole },
  { key: "landings", label: "Landings", help: "Times you set the ship down on a body.", fmt: whole },
  { key: "jumps", label: "Jumps", help: "Hyperspace jumps.", fmt: whole },
  { key: "ly", label: "Distance", help: "Light years jumped, added up jump by jump.", fmt: (v) => (v === 0 ? "0 ly" : fmtLy(v)) },
  { key: "honks", label: "Honks", help: "Discovery scans (D-Scan).", fmt: whole },
  { key: "credits", label: "Credits", help: "What you sold and were paid, less what trade goods cost you.", fmt: fmtCrTick },
  { key: "hours", label: "Time played", help: "From the first to the last line of each journal.", fmt: fmtHours },
];

export const measureInfo = (key: Measure): MeasureInfo => MEASURES.find((m) => m.key === key)!;

/** A count by the hour, jump or body: "412", "11.3", "4", "0.15". */
export function fmtRate(v: number): string {
  if (v > 0 && v < 0.01) return "<0.01";
  return v >= 100 ? whole(v) : String(Number(v.toFixed(v < 1 ? 2 : 1)));
}

/** A figure as it is, or by the hour with the hours it took. */
export const figure = (v: number, hours: number | null, fmt: (v: number) => string = whole): string =>
  hours == null ? fmt(v) : `${(fmt === whole ? fmtRate : fmt)(v / hours)}/h`;

/** What an Overview card shows: a count as it is, or by the hour, jump or body. */
export interface Shown extends Omit<MeasureInfo, "key"> {
  key: Measure | "firstShare" | "bodiesPerJump" | "exobioPerJumps";
  /** The label in a chart's heading. */
  title: string;
  of: Measure;
  per: "hours" | "jumps" | "bodies" | null;
}

const RATIOS: readonly Shown[] = [
  { key: "firstShare", label: "First discovery share", title: "First discovery share", help: "How many of the bodies you scanned nobody had scanned before you.", fmt: (v) => fmtPct(v * 100), of: "firsts", per: "bodies" },
  { key: "bodiesPerJump", label: "Bodies per jump", title: "Bodies per jump", help: "Bodies scanned for each hyperspace jump.", fmt: fmtRate, of: "bodies", per: "jumps" },
  { key: "exobioPerJumps", label: "Exobiology per 100 jumps", title: "Exobiology per 100 jumps", help: "Plants sampled three times for every hundred hyperspace jumps.", fmt: (v) => fmtRate(v * 100), of: "exobio", per: "jumps" },
];

/** The cards; by the hour played, time played itself and what is already a ratio stay as they are. */
export const shownMeasures = (perHour: boolean): Shown[] => [
  ...MEASURES.map((m): Shown =>
    perHour && m.key !== "hours"
      ? { ...m, title: `${m.label} per hour,`, fmt: (v) => figure(v, 1, m.fmt), of: m.key, per: "hours" }
      : { ...m, title: m.label, of: m.key, per: null },
  ),
  ...RATIOS,
];
export const isShown = (v: unknown): v is Shown["key"] => [...MEASURES, ...RATIOS].some((m) => m.key === v);

/** What the whole period comes to; null when there is nothing to divide by. */
export function periodValue(s: StatsSlice, m: Shown): number | null {
  const n = (k: Measure): number => (k === "credits" ? s.income.reduce((t, c) => t + c.credits, 0) : k === "hours" ? s.playedHours : s.counts[k]);
  if (!m.per) return n(m.of);
  const by = n(m.per);
  return by >= (m.per === "hours" ? MIN_RATE_HOURS : 1) ? n(m.of) / by : null;
}

/** Less than this in one column, square or row is too little for a rate: one lucky jump is not "80 bodies per jump". */
const enoughOf = (per: "hours" | "jumps" | "bodies", unit: BucketUnit): number =>
  per === "hours" ? (unit === "hour" ? 0.25 : 1) : per === "jumps" ? 5 : 10;

/** What one column, square or row comes to; null when there is too little to divide by. */
export function bucketValue(b: StatsBucket, m: Shown, unit: BucketUnit): number | null {
  if (!m.per) return b[m.of];
  return b[m.per] >= enoughOf(m.per, unit) ? b[m.of] / b[m.per] : null;
}

/** Why {@link bucketValue} has no answer: "3 jumps, too few to say". */
export function tooLittle(b: StatsBucket, m: Shown): string {
  if (b.hours <= 0) return "not played";
  return m.per === "hours" ? `${fmtHours(b.hours)} played, too short to say` : `${whole(b[m.per!])} ${m.per === "jumps" ? (b.jumps === 1 ? "jump" : "jumps") : b.bodies === 1 ? "body" : "bodies"}, too few to say`;
}

/** The days a ranking leaves out, as a sentence; null for a plain count. */
export const enoughNote = (m: Shown): string | null =>
  m.per ? `Only days with at least ${m.per === "hours" ? "an hour played" : `${enoughOf(m.per, "day")} ${m.per}`}.` : null;

/** Dates as the English screens write them, whatever the PC's own language. */
export const dateOf = (ms: number, o: Intl.DateTimeFormatOptions): string => new Date(ms).toLocaleDateString("en-GB", o);
export const clockOf = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const longDay = (ms: number): string => dateOf(ms, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Midnight of the day `n` days after the one holding `ms`, across clock changes. */
export function dayStart(ms: number, n = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/**
 * Colour steps 1 to 5: four limits that part the values above zero into fifths, so one record day does not wash out the
 * rest. Counts part at whole numbers, rates wherever the fifths fall.
 */
export function stepLimits(values: readonly number[], counts = true): number[] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [];
  if (!counts) return [0.2, 0.4, 0.6, 0.8].map((part) => v[Math.floor(part * (v.length - 1))]!);
  const limits: number[] = [];
  for (const part of [0.2, 0.4, 0.6, 0.8]) {
    const x = Math.max(v[Math.floor(part * (v.length - 1))]!, (limits.at(-1) ?? 0) + 1);
    limits.push(Math.round(x));
  }
  return limits;
}

/** 0 for nothing, else 1 to 5. */
export const stepOf = (v: number, limits: readonly number[]): number => (v > 0 ? 1 + limits.filter((l) => v > l).length : 0);

/** Something was counted or played. */
export const isActive = (b: StatsBucket): boolean => b.hours > 0 || b.bodies + b.jumps + b.exobio + b.landings > 0 || b.credits !== 0;
