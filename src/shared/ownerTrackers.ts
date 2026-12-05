/**
 * The owner's research trackers (owner 2026-12-05; docs/plan-1.4.5.md §4l): only in his own exe, never in a build for
 * others (server/ownerTools.ts). "Body count predictions > make something that tracks them, predicted vs reality, and we
 * will investigate further"; "Metallicity seed > ... something that tracks different materials per system and so on".
 */

/** The body count predictors judged, each one step on from the last. */
export const BODY_PREDICTORS = ["dice", "star", "metal", "shown"] as const;
export type BodyPredictor = (typeof BODY_PREDICTORS)[number];

export const BODY_PREDICTOR_WORDS: Record<BodyPredictor, string> = {
  dice: "Dice alone (age path, richness)",
  star: "+ planets or none by the main star",
  metal: "+ the boxel's metallicity",
  shown: "+ the boxel's other scanned systems (as Boxels shows)",
};

export interface PredictionError {
  n: number;
  /** Mean absolute miss, bodies a system. */
  miss: number;
  /** Mean of predicted minus real (+: predicted too many). */
  bias: number;
}

export interface BodyTrackRow {
  system: string;
  id64: string;
  boxel: string;
  code: string;
  visitedAt: string | null;
  /** The discovery scan's count: the truth. */
  real: number;
  scanned: number;
  /** Every body the honk counted is scanned: planets and gas giants are known. */
  whole: boolean;
  planets: number | null;
  gasGiant: boolean | null;
  star: string | null;
  metal: { factor: number; from: string; level: string } | null;
  pred: Record<BodyPredictor, number>;
  /** The predicted share of such systems with planets (metal-moved mixture), null without a main star group. */
  planetShare: number | null;
}

export interface BodyTrackGroup {
  key: string;
  err: Record<BodyPredictor, PredictionError>;
  /** Systems scanned whole: the predicted share with planets against the real share. */
  planets: { n: number; predicted: number; real: number };
}

export interface BodyTrackReport {
  ok: true;
  systems: number;
  all: BodyTrackGroup;
  byCode: BodyTrackGroup[];
  byLevel: BodyTrackGroup[];
  /** How far off, in bands of the miss as shown: 0-2, 3-5, 6-10, 11-20, 21+. */
  missBands: { label: string; n: number }[];
  /** The newest systems first, at most 200 (the CSV has all). */
  recent: BodyTrackRow[];
  ms: number;
  /** Of `ms`, reading the boxels' metallicity. */
  metalMs?: number;
  /** Before `ms`, in slices with the app free between them: the journals' discovery scans and the boxels' readings. */
  journalMs?: number;
}

/** One planet class in one metallicity level: its bodies' mean composition, helium and surface materials. */
export interface MaterialsCell {
  cls: string;
  n: number;
  /** Share of the level's planets in this class. */
  share: number;
  /** Mean fractions, over bodies whose scan gave a composition. */
  ice: number | null;
  rock: number | null;
  metal: number | null;
  /** Gas giants: mean helium %, over those with an atmosphere read. */
  helium: number | null;
  /** Landables: mean surface material %, by element, the most common first. */
  materials: { name: string; pct: number; n: number }[];
}

export interface MaterialsLevel {
  level: string;
  systems: number;
  bodies: number;
  cells: MaterialsCell[];
}

export interface MaterialsReport {
  ok: true;
  systems: number;
  bodies: number;
  levels: MaterialsLevel[];
  ms: number;
  metalMs?: number;
}

export const r2 = (x: number) => Math.round(x * 100) / 100;

/** The mean miss and bias of predicted − real pairs. */
export function predictionError(pairs: readonly (readonly [number, number])[]): PredictionError {
  const n = pairs.length;
  if (!n) return { n: 0, miss: 0, bias: 0 };
  let a = 0;
  let b = 0;
  for (const [p, r] of pairs) {
    a += Math.abs(p - r);
    b += p - r;
  }
  return { n, miss: r2(a / n), bias: r2(b / n) };
}

/** A group's errors for every predictor, and its planets-or-none check on the systems scanned whole. */
export function bodyTrackGroup(key: string, rows: readonly BodyTrackRow[]): BodyTrackGroup {
  const err = {} as Record<BodyPredictor, PredictionError>;
  for (const p of BODY_PREDICTORS) err[p] = predictionError(rows.map((r) => [r.pred[p], r.real] as const));
  const whole = rows.filter((r) => r.whole && r.planets != null && r.planetShare != null);
  const n = whole.length;
  return {
    key,
    err,
    planets: {
      n,
      predicted: n ? r2(whole.reduce((t, r) => t + r.planetShare!, 0) / n) : 0,
      real: n ? r2(whole.filter((r) => r.planets! > 0).length / n) : 0,
    },
  };
}

export const MISS_BANDS: readonly [string, number][] = [
  ["0-2", 2],
  ["3-5", 5],
  ["6-10", 10],
  ["11-20", 20],
  ["21+", Infinity],
];

export function missBands(rows: readonly BodyTrackRow[]): { label: string; n: number }[] {
  const out = MISS_BANDS.map(([label]) => ({ label, n: 0 }));
  for (const r of rows) {
    const miss = Math.abs(Math.round(r.pred.shown) - r.real);
    out[MISS_BANDS.findIndex(([, top]) => miss <= top)]!.n++;
  }
  return out;
}

const csvCell = (v: unknown): string => {
  if (v == null) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Rows as CSV, the header from `cols`. */
export function toCsv(cols: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return `${[cols.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n")}\n`;
}
