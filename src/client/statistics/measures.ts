/** What Statistics can count over time, and how each reads. */
import { fmtCrTick, fmtLy } from "@shared/format";
import type { CountKey, StatsBucket } from "@shared/statisticsWindows";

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
export const isMeasure = (v: unknown): v is Measure => MEASURES.some((m) => m.key === v);

/** Dates as the English screens write them, whatever the PC's own language. */
export const dateOf = (ms: number, o: Intl.DateTimeFormatOptions): string => new Date(ms).toLocaleDateString("en-GB", o);
export const clockOf = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const longDay = (ms: number): string => dateOf(ms, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Midnight of the day `n` days after the one holding `ms`, across clock changes. */
export function dayStart(ms: number, n = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** Colour steps 1 to 5: four limits that part the values above zero into fifths, so one record day does not wash out the rest. */
export function stepLimits(values: readonly number[]): number[] {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return [];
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
