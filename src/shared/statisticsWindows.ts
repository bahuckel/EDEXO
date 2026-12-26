/**
 * The Statistics screen's data and the arithmetic on it.
 *
 * The server sends every quarter of an hour the journals hold something for (a few thousand rows), and the browser
 * cuts them: any window, the one before it, a month of days, one day in its 96 quarters, in the PC's own time. So a
 * window is a click, not a request.
 *
 * Two honesty rules:
 * - Windows are wall-clock, not play time, so each also says how many hours were played in it.
 * - Credits per hour is one number per window against session time, never a rate per source: no journal line says which
 *   minutes were trading, and a rate divided by whole-session hours flatters whatever was done least.
 */
import { INCOME_CATEGORY_LABEL, type IncomeCategory } from "./incomeCategories.js";
import type { CarrierUpkeepEstimate } from "./carrierUpkeep.js";
import type { JournalHistoryPreset } from "./journalHistoryPreset.js";
import type { RankEstimateDTO } from "./rankProgress.js";

export type StatsWindowKey = "24h" | "7d" | "30d" | "90d" | "365d" | "all";

const HOUR = 3_600_000;

/** `days` counts today: "7 days" starts at midnight six days ago, so a day is never cut in half. Null is everything. */
export const STATS_WINDOWS: readonly { key: StatsWindowKey; label: string; days: number | null }[] = [
  { key: "24h", label: "24 hours", days: null },
  { key: "7d", label: "7 days", days: 7 },
  { key: "30d", label: "30 days", days: 30 },
  { key: "90d", label: "90 days", days: 90 },
  { key: "365d", label: "365 days", days: 365 },
  { key: "all", label: "All", days: null },
];

/** Start of a window in the PC's own time, or null for "all". */
export function windowStartMs(key: StatsWindowKey, nowMs: number): number | null {
  if (key === "24h") return nowMs - 24 * HOUR;
  const days = STATS_WINDOWS.find((w) => w.key === key)?.days;
  if (days == null) return null;
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).getTime();
}

/**
 * How many hours of play fall inside the window. Sessions are clipped to it: a five-hour session that began thirty
 * hours ago gives "last 24 hours" only its last part.
 */
export function playedHoursInWindow(
  sessions: readonly (readonly [fromMs: number, toMs: number])[],
  startMs: number | null,
  nowMs: number,
): number {
  let ms = 0;
  for (const [a, b] of sessions) {
    const from = startMs == null ? a : Math.max(a, startMs);
    const to = Math.min(b, nowMs);
    if (to > from) ms += to - from;
  }
  return ms / HOUR;
}

export interface CategoryTotal {
  category: IncomeCategory;
  credits: number;
  /** How many journal events made it up, so a single big sale is distinguishable from a grind. */
  events: number;
}

/** One carrier's account, its identity, and what it costs to run. */
export interface CarrierAccountDTO {
  carrierId: number;
  /** As the commander named it; empty when no event has said. */
  name: string;
  callsign: string;
  /** Raw `CarrierType` from the journal, e.g. `FleetCarrier`. Rendered, never switched on. */
  type: string;
  /** Every reading, oldest first. */
  balance: { at: string; balance: number; reserve: number | null; available: number | null }[];
  /** The newest reading of all time, even when it predates the window. */
  latest: { at: string; balance: number; reserve: number | null; available: number | null } | null;
  /**
   * What it costs each week and how long the balance lasts, measured from this carrier's own
   * readings over all of history — upkeep is a property of the carrier, not of the last 24 hours,
   * and the readings are sparse enough that a window would usually hold none.
   */
  upkeep: CarrierUpkeepEstimate;
}

export const QUARTER_MS = 15 * 60_000;

/** Three minutes: a rate over less play than this is a number that looks real and is not. */
export const MIN_RATE_HOURS = 0.05;

/** What a quarter of an hour counts, in the order its row holds them (after the quarter itself). */
export const COUNT_KEYS = ["bodies", "firsts", "mapped", "exobio", "jumps", "ly", "honks", "landings", "footfalls"] as const;
export type CountKey = (typeof COUNT_KEYS)[number];
export type Counts = Record<CountKey, number>;

export interface StatisticsDTO {
  /** `[quarter hour since 1970 (UTC), ...COUNT_KEYS]`, oldest first. A body counts once per journal, belts never. */
  quarters: number[][];
  /** Which stars and worlds those bodies were: `[quarter, index into names, how many]`. */
  worlds: { names: { name: string; star: boolean }[]; rows: [number, number, number][] };
  /** Each species finished (third sample): `[quarter, index into names, 1 with the first-footfall bonus]`. */
  species: { names: { name: string; genus: string; credits: number | null }[]; rows: [number, number, 0 | 1][] };
  /** `[quarter, source, credits (a purchase negative), sales]`. */
  income: [number, IncomeCategory, number, number][];
  /** Exobiology sold: `[quarter, base value, first-footfall bonus]`. */
  bioSales: [number, number, number][];
  /** `[from, to]` in ms, oldest first. */
  sessions: [number, number][];
  /** Commander credits over time, as stated by the journal. Steps, never interpolated. */
  commanderBalance: { at: string; credits: number }[];
  /** One entry per carrier the journals have seen, newest reading first: each its own account and upkeep. */
  carriers: CarrierAccountDTO[];
  /** Rank with about how many credits to the next (shared/rankProgress.ts). Whole history. */
  ranks: { explore: RankEstimateDTO | null; exobio: RankEstimateDTO | null };
  /** Journals the scan read, and the setting that limits them ("all" when it does not). */
  filesRead: number;
  history: JournalHistoryPreset;
}

/** With the first-footfall bonus Vista Genomics pays the list price and four times as much on top. */
export const FOOTFALL_BONUS = 4;

export interface StatsSlice {
  /** Totals by source, largest first; a source with nothing keeps its row. Trading may be negative. */
  income: CategoryTotal[];
  /** What was earned: the sources above zero. */
  totalCredits: number;
  playedHours: number;
  /** Null when nothing was played: no play time means the question has no answer. */
  creditsPerHour: number | null;
  counts: Counts;
  worlds: { name: string; star: boolean; n: number }[];
  /** `credits`: its list price; `firsts`: how many of the `n` pay the first-footfall bonus. */
  species: { name: string; genus: string; credits: number | null; n: number; firsts: number }[];
  bioBase: number;
  bioBonus: number;
}

const emptyCounts = (): Counts => Object.fromEntries(COUNT_KEYS.map((k) => [k, 0])) as Counts;

function addRow(into: Counts, row: readonly number[]): void {
  COUNT_KEYS.forEach((k, i) => (into[k] += row[i + 1] ?? 0));
}

/** Everything between two moments (`fromMs` null: from the first journal), to the quarter of an hour. */
export function sliceStatistics(d: StatisticsDTO, fromMs: number | null, toMs: number): StatsSlice {
  const lo = fromMs == null ? -Infinity : Math.floor(fromMs / QUARTER_MS);
  const hi = Math.ceil(toMs / QUARTER_MS);
  const inside = (r: readonly unknown[]) => (r[0] as number) >= lo && (r[0] as number) < hi;

  // Every source starts at zero: a window without combat still says so.
  const by = new Map<IncomeCategory, CategoryTotal>(
    (Object.keys(INCOME_CATEGORY_LABEL) as IncomeCategory[]).map((c) => [c, { category: c, credits: 0, events: 0 }]),
  );
  for (const r of d.income) {
    const into = inside(r) ? by.get(r[1]) : undefined;
    if (!into) continue;
    into.credits += r[2];
    into.events += r[3];
  }
  const income = [...by.values()].sort((a, b) => b.credits - a.credits);
  const totalCredits = income.reduce((s, c) => s + Math.max(0, c.credits), 0);
  const playedHours = playedHoursInWindow(d.sessions, fromMs, toMs);

  const counts = emptyCounts();
  for (const r of d.quarters) if (inside(r)) addRow(counts, r);

  const tally = (rows: readonly (readonly number[])[], n: number, of: (r: readonly number[]) => number) => {
    const t = new Array<number>(n).fill(0);
    for (const r of rows) if (inside(r)) t[r[1]!]! += of(r);
    return t;
  };
  const ranked = <T extends { n: number }>(rows: T[]) => rows.filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const worldsN = tally(d.worlds.rows, d.worlds.names.length, (r) => r[2]!);
  const speciesN = tally(d.species.rows, d.species.names.length, () => 1);
  const firsts = tally(d.species.rows, d.species.names.length, (r) => r[2]!);
  let bioBase = 0;
  let bioBonus = 0;
  for (const r of d.bioSales)
    if (inside(r)) {
      bioBase += r[1];
      bioBonus += r[2];
    }
  return {
    income,
    totalCredits,
    playedHours,
    creditsPerHour: playedHours >= MIN_RATE_HOURS ? totalCredits / playedHours : null,
    counts,
    worlds: ranked(d.worlds.names.map((x, i) => ({ ...x, n: worldsN[i]! }))),
    species: ranked(d.species.names.map((x, i) => ({ ...x, n: speciesN[i]!, firsts: firsts[i]! }))),
    bioBase,
    bioBonus,
  };
}

/** One bar or square: everything counted between two edges, what was earned and how long was played. */
export interface StatsBucket extends Counts {
  from: number;
  to: number;
  credits: number;
  hours: number;
}

/** The counts between each two neighbouring `edges` (ms, ascending): days, weeks, quarters of an hour. */
export function bucketStatistics(d: StatisticsDTO, edges: readonly number[]): StatsBucket[] {
  const out: StatsBucket[] = [];
  for (let i = 0; i + 1 < edges.length; i++) out.push({ ...emptyCounts(), from: edges[i]!, to: edges[i + 1]!, credits: 0, hours: 0 });
  /** The bucket holding `t`, or -1 before the first; `out.length` after the last. */
  const at = (t: number) => {
    let a = 0;
    let b = edges.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (edges[m]! <= t) a = m + 1;
      else b = m;
    }
    return a - 1;
  };
  for (const r of d.quarters) {
    const b = out[at(r[0]! * QUARTER_MS)];
    if (b) addRow(b, r);
  }
  for (const r of d.income) {
    const b = out[at(r[0] * QUARTER_MS)];
    if (b) b.credits += r[2];
  }
  for (const [from, to] of d.sessions)
    for (let i = Math.max(0, at(from)); i < out.length && out[i]!.from < to; i++)
      out[i]!.hours += Math.max(0, Math.min(to, out[i]!.to) - Math.max(from, out[i]!.from)) / HOUR;
  return out;
}

/** Days played one after the other: how many, the first and the last one's midnight. */
export interface PlayStreak {
  days: number;
  from: number;
  to: number;
}

/**
 * The run of days played that still goes on, and the longest one ever (the latest of equal ones), in the PC's own
 * days. A run goes on until a whole day passes without play, so today is not missed before it is over.
 */
export function playStreaks(sessions: readonly (readonly [fromMs: number, toMs: number])[], nowMs: number): { now: PlayStreak | null; longest: PlayStreak | null } {
  // Calendar days counted in UTC are 24 hours apart, whatever the clocks did.
  const dayNo = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  const played = new Set<number>();
  for (const [a, b] of sessions) {
    if (b <= a || a > nowMs) continue;
    const last = dayNo(new Date(Math.min(b, nowMs + 1) - 1));
    for (let n = dayNo(new Date(a)); n <= last; n++) played.add(n);
  }
  const midnight = (n: number) => {
    const u = new Date(n * 86_400_000);
    return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()).getTime();
  };
  let longest: { first: number; last: number } | null = null;
  let run: { first: number; last: number } | null = null;
  for (const n of [...played].sort((x, y) => x - y)) {
    run = run && n === run.last + 1 ? { first: run.first, last: n } : { first: n, last: n };
    if (!longest || run.last - run.first >= longest.last - longest.first) longest = run;
  }
  const streak = (r: { first: number; last: number } | null): PlayStreak | null =>
    r && { days: r.last - r.first + 1, from: midnight(r.first), to: midnight(r.last) };
  return { now: run && run.last >= dayNo(new Date(nowMs)) - 1 ? streak(run) : null, longest: streak(longest) };
}

export type BucketUnit = "hour" | "day" | "week" | "month";

/** Midnight, Monday or the 1st in the PC's own time, stepping over a clock change; hours on the hour. */
export function bucketEdges(fromMs: number, toMs: number, unit: BucketUnit): number[] {
  const d = new Date(fromMs);
  let y = d.getFullYear();
  let m = d.getMonth();
  let day = d.getDate();
  if (unit === "hour") {
    const edges: number[] = [];
    let t = new Date(y, m, day, d.getHours()).getTime();
    for (; t < toMs; t += HOUR) edges.push(t);
    return [...edges, t];
  }
  if (unit === "week") day -= (d.getDay() + 6) % 7;
  if (unit === "month") day = 1;
  const edges: number[] = [];
  for (;;) {
    const t = new Date(y, m, day).getTime();
    edges.push(t);
    if (t >= toMs) return edges;
    if (unit === "month") m += 1;
    else day += unit === "week" ? 7 : 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
}
