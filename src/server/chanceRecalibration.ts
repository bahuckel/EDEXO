/**
 * The FSS chance, corrected to how often rows like it came true (owner, 2026-11-02: "if no real results are lost,
 * implement the FSS chance correction"; study in docs/chance-recal-02112026.md).
 *
 * Pooled over all genera the shown chances were honest, but per genus they leaned in opposite directions: Bacterium
 * rows said 66 % came true 50 %, Stratum rows said 25 % came true 37 %, Tussock rows said 75 % came true 96 %. Each
 * genus with enough rows has its own monotone map of shown → real (data/exomastery/chance-recalibration.json, fitted
 * on fully identified bodies of the EDDN year, scored on the October hold-out: Brier on rows under 99.5 % 0.154 →
 * 0.145); the others share one pooled map.
 *
 * Display only. Rows already demoted are not touched, rows at 99.5 % or more are left alone, and every corrected row
 * stays between 1 % and 99.5 %, so which rows show is the same as without it; the chance, the expected value and the
 * order inside a genus move.
 *
 * After a DSS the question is which species of a known genus, which a per-row map does not answer (1.2.19's
 * dss_soften study). There the genus's rows already add up to its share, but the split inside it was too sure: rows
 * said 65-80 % came true 60 %, rows said 0-10 % came true 7 % (1.4.0 year run). Each genus with its own fitted power
 * (`dssSoften`, owner 2026-11-26) softens (T < 1) or sharpens (T > 1) its rows as p^T, scaled back to the genus's own
 * total: the order inside the genus, the genus total and which rows show stay as they were (the 1 % minimum can add
 * a point to a sharpened genus). A genus with a row at 99.5 % or more is left alone.
 *
 * 2026-12-13 (1.4.7): the refitted species split (speciesSplit.ts, eight genera) made the split inside Stratum, Tubus,
 * Cactoida, Clypeus, Concha and Fungoida trustworthy, and the old powers (0.05-0.65) flattened it: after a DSS rows
 * said 65-80 % came true 81 %. Refitted the 1.4.0 way to 0.9-1.1 (every band within 2.9 points, held-back Brier
 * 0.05132 -> 0.05106, no true row added under 1 %); the FSS maps of Stratum, Tubus, Cactoida and Sinuous Tuber
 * refitted on the new split's chances (research-13122026/species-logodds.md §10). The five near-neutral powers stay
 * just off 1 on purpose: at exactly 1 the softening and its 1 % floor are skipped.
 *
 * 2026-12-17 (1.4.8, owner: "4 signals, 8 candidates" on Leamao BA-A f2076 2 c): one map per genus cannot tell bodies
 * apart. Tussock rows that read under 15 % came true 34 % of the time over the year, so the map lifted them, but on
 * rocky methane bodies with major silicate volcanism the same rows came true 0 of 63 times while reading 27 %. Before a
 * DSS each row now takes the map of the finest body type that held enough rows (`cells`, levels in `cellLevels`:
 * atmosphere, + volcanism none / any, + signal count 1-4+, + planet class), each cell fitted toward its parent cell's
 * map (8 pseudo-rows per 5 % bin; a cell needs 30 rows), the genus map above them. Year run of the 1.4.8 genus table,
 * fit on 4 of 5 parts of the bodies, scored on the fifth: Brier on rows under 99.5 % 0.1481 -> 0.1411, better for every
 * genus (docs/perf/1.4.8/yr/recal_shrink.py). Which rows show is unchanged.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { PlanetScan, SpeciesMatch } from "../shared/types.js";

type Point = [shown: number, real: number];

interface RecalFile {
  pooled: Point[];
  genera: Record<string, Point[]>;
  /** Before a DSS, per body type: "genus|atmosphere|volcanism|signals|class" keys, coarse levels first in `cellLevels`. */
  cells: Record<string, Point[]>;
  cellLevels: (keyof RecalBodyFacts)[][];
  /** After a DSS: the power each genus's chances are raised to (absent: left as they are). */
  dssSoften: Record<string, number>;
}

/** Rows at or above this are left as they are: the matcher is sure, and the map was not fitted there. */
const TOP_PCT = 99.5;
const MIN_PCT = 1;

let cache: { root: string; file: RecalFile | null } | null = null;

export function clearChanceRecalibrationCache(): void {
  cache = null;
}

function load(root: string): RecalFile | null {
  if (cache?.root === root) return cache.file;
  let file: RecalFile | null = null;
  try {
    const p = path.join(root, "data", "exomastery", "chance-recalibration.json");
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as Partial<RecalFile>;
      if (Array.isArray(j.pooled) && j.pooled.length && j.genera) {
        file = {
          pooled: j.pooled,
          genera: j.genera,
          dssSoften: j.dssSoften && typeof j.dssSoften === "object" ? j.dssSoften : {},
          cells: j.cells && typeof j.cells === "object" ? j.cells : {},
          cellLevels: Array.isArray(j.cellLevels) ? j.cellLevels : [],
        };
      }
    }
  } catch {
    file = null;
  }
  cache = { root, file };
  return file;
}

/** The map's value at `x` (a fraction): linear between points, through 0 below the first and 1 past the last. */
function along(m: Point[], x: number): number {
  const first = m[0]!;
  const last = m[m.length - 1]!;
  if (x <= first[0]) return first[0] > 0 ? (first[1] * x) / first[0] : first[1];
  if (x >= last[0]) return last[1] + ((x - last[0]) * (1 - last[1])) / Math.max(1e-9, 1 - last[0]);
  for (let i = 1; i < m.length; i++) {
    const [x0, y0] = m[i - 1]!;
    const [x1, y1] = m[i]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-9, x1 - x0);
  }
  return last[1];
}

/** The body facts the per-type maps are keyed on, spelt as the fit read them (EDDN's journal fields). */
export interface RecalBodyFacts {
  /** The journal's AtmosphereType ("Methane", "CarbonDioxideRich"; "None" when airless). */
  atmo: string;
  volc: "none" | "volc";
  /** The FSS biological signal count, 1-4 ("4" = four or more); null when not known. */
  sig: string | null;
  cls: "rocky" | "hmc" | "icy" | "rocky-ice" | "other";
}

const CLASS_KEYS: Readonly<Record<string, RecalBodyFacts["cls"]>> = {
  "rocky body": "rocky",
  "high metal content body": "hmc",
  "icy body": "icy",
  "rocky ice body": "rocky-ice",
};

/** The facts of a scanned body for the per-type maps; null without a planet class. */
export function recalBodyFacts(
  scan: Pick<PlanetScan, "PlanetClass" | "AtmosphereType" | "Volcanism"> | null | undefined,
  signals: number | null | undefined,
): RecalBodyFacts | null {
  const pc = scan?.PlanetClass?.trim().toLowerCase();
  if (!pc) return null;
  const atmo = scan?.AtmosphereType?.trim() || "None";
  const v = (scan?.Volcanism ?? "").trim().toLowerCase();
  const n = typeof signals === "number" && Number.isFinite(signals) && signals >= 1 ? String(Math.min(4, Math.trunc(signals))) : null;
  return { atmo, volc: !v || v === "no volcanism" ? "none" : "volc", sig: n, cls: CLASS_KEYS[pc] ?? "other" };
}

/** The finest per-type map for a row, or null (the genus map then). A level needing an unknown fact is skipped. */
function cellMap(file: RecalFile, genus: string, facts: RecalBodyFacts | null | undefined): Point[] | null {
  if (!facts) return null;
  for (let i = file.cellLevels.length - 1; i >= 0; i--) {
    const level = file.cellLevels[i]!;
    const parts = level.map((k) => facts[k]);
    if (parts.some((x) => x == null)) continue;
    const m = file.cells[`${genus}|${parts.join("|")}`];
    if (m?.length) return m;
  }
  return null;
}

/**
 * The corrected FSS chance of a row of `genus` shown at `pct`, or `pct` itself when there is nothing to correct. With
 * the body's facts the finest per-type map that holds one is used, else the genus's.
 */
export function recalibratedChance(root: string, genus: string, pct: number, facts?: RecalBodyFacts | null): number {
  if (!Number.isFinite(pct) || pct >= TOP_PCT) return pct;
  const file = load(root);
  if (!file) return pct;
  const g = genus.trim().toLowerCase();
  const m = cellMap(file, g, facts) ?? file.genera[g] ?? file.pooled;
  return round1(along(m, pct / 100) * 100);
}

const round1 = (v: number) => Math.round(Math.min(TOP_PCT, Math.max(MIN_PCT, v)) * 10) / 10;

/**
 * After a DSS: each genus's listed rows raised to its power and scaled back to the genus's total. Exported for tests.
 * `soften` maps the lower-case genus to its power.
 */
export function softenAfterDss(matches: SpeciesMatch[], soften: Readonly<Record<string, number>>): void {
  const byGenus = new Map<string, SpeciesMatch[]>();
  for (const m of matches) {
    const p = m.presenceProbabilityPercent;
    if (m.unlikely || typeof p !== "number" || !Number.isFinite(p)) continue;
    const g = m.entry.genus.trim().toLowerCase();
    const rows = byGenus.get(g);
    if (rows) rows.push(m);
    else byGenus.set(g, [m]);
  }
  for (const [g, rows] of byGenus) {
    const t = soften[g];
    if (rows.length < 2 || typeof t !== "number" || !Number.isFinite(t) || t <= 0 || t === 1) continue;
    const ps = rows.map((m) => m.presenceProbabilityPercent as number);
    if (ps.some((p) => p >= TOP_PCT)) continue;
    const total = ps.reduce((a, p) => a + p, 0);
    const w = ps.map((p) => Math.max(p, 1e-4) ** t);
    const sw = w.reduce((a, x) => a + x, 0);
    if (!(total > 0) || !(sw > 0)) continue;
    rows.forEach((m, i) => {
      const v = round1((total * w[i]!) / sw);
      if (v === ps[i]) return;
      m.chanceBeforeRecal = ps[i];
      m.presenceProbabilityPercent = v;
    });
  }
}

/**
 * After a DSS no shown row reads under this (owner 2026-12-15: "Floor at 0.3 %"). The softening leaves a genus alone
 * when one of its rows is at 99.5 % or more, so its other rows kept the model's 0.1-0.5 %; over the EDDN year rows
 * under 1 % after a DSS came true 0.31 % of the time (10 of 3,216; 0 of 47 on hold-out D, 1 of 68 on the fresh judge;
 * docs/perf/1.4.7/dss-floor/measure.py). A 1 % floor would have said three times that.
 */
export const DSS_MIN_PCT = 0.3;

/**
 * Raises every shown row under {@link DSS_MIN_PCT} after a DSS to it. Display only, like the softening's 1 % minimum:
 * which rows show and their order stay as they were (a tie is broken by the chance before, kept on the row for its
 * "why this chance"); the genus total can grow by a few tenths.
 */
export function floorAfterDss(matches: SpeciesMatch[]): void {
  for (const m of matches) {
    const p = m.presenceProbabilityPercent;
    if (m.unlikely || typeof p !== "number" || !Number.isFinite(p) || p >= DSS_MIN_PCT) continue;
    m.chanceBeforeRecal ??= p;
    m.presenceProbabilityPercent = DSS_MIN_PCT;
  }
}

/**
 * Corrects the shown rows' chances: per row before a DSS, per genus after one. The chance before is kept on the row
 * for its "why this chance".
 */
export function recalibrateChances(
  matches: SpeciesMatch[],
  afterDss: boolean,
  root: string,
  /** The body, for the per-type maps before a DSS (absent: the genus maps). */
  facts?: RecalBodyFacts | null,
): void {
  if (afterDss) {
    const file = load(root);
    if (file) softenAfterDss(matches, file.dssSoften);
    floorAfterDss(matches);
    return;
  }
  for (const m of matches) {
    const p = m.presenceProbabilityPercent;
    if (m.unlikely || typeof p !== "number" || !Number.isFinite(p) || p >= TOP_PCT) continue;
    const v = recalibratedChance(root, m.entry.genus, p, facts);
    if (v === p) continue;
    m.chanceBeforeRecal = p;
    m.presenceProbabilityPercent = v;
  }
}
