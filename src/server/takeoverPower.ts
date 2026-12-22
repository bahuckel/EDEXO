/**
 * More candidate genera than FSS signals: who gets them (owner: "how many times does Aurasus win over Tectonicas when
 * they are fighting for only 1 signal ... for every pair that shares conditions").
 *
 * The passes before this one judge a genus against bodies like this one, but not against the other candidates on this
 * body: the chances of a one-signal body could add up to 111 %. And the map behind them (chanceRecalibration.ts) was
 * fitted on fully logged bodies, which lean towards what people land for: Stratum read 41 % on one-signal HMC bodies
 * with thin CO2 at 200-300 K, where the DSS lists have it on 18 %.
 *
 * Here every genus has a strength on a body of this kind, and exactly as many genera are present as there are signals
 * left. A genus's chance is the share of those line-ups it is in. The strength is
 *
 *   pull × log-odds of the model's own chance (before the map) + what the conditions add for that genus
 *
 * where the pull is the genus's own on this kind of body (planet class with atmosphere): Bark Mounds and Brain Trees
 * grow by position, which the lists cannot show and the model knows.
 *
 * with the conditions (planet class with atmosphere, crossed with signal count, 10 K band, gravity band, pressure band
 * and volcanism; the host star's class) in `data/exomastery/takeover-power.json`. Fitted on the DSS genus lists of the
 * Spansh dump: a DSS names every genus, so nobody's choice of landing is in it. On systems the fit never saw the error
 * (Brier) of the genus chances falls from 0.085 to 0.063, for every genus and every signal count.
 *
 * Numbers only: which rows show is decided before this and does not change, a genus's species keep their shares of it,
 * and no row goes under 1 %. A body with a signal for every candidate, without a signal count or with a DSS is left
 * alone. On a kind of body with too few in the lists (`kinds` holds the others) the shown chances are only made to add
 * up to the signals.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { hostStarClassKey } from "../shared/hostStarClass.js";
import { ATM_TO_PA, EARTH_G_MS2 } from "../shared/journalPhysics.js";
import type { BodyExoState, PlanetScan, SpeciesDatabase, SpeciesMatch, SpeciesMatchContext } from "../shared/types.js";
import { atmosphereKey, bodyFacts, volcanismKind } from "./genusBodySplit.js";
import { GENUS_PRIOR_GRAVITY_BANDS_G, GENUS_PRIOR_PRESSURE_BANDS_ATM, genusPriorKey } from "./genusPrior.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { signalSlots } from "./presenceFloors.js";

interface TakeoverFile {
  formatVersion: number;
  /** How much the model's own log-odds count, before a genus's own part of it (`<genus>|pull|<kind>` in `add`). */
  pull: number;
  /** The kinds of body ({@link takeoverKind}) with enough bodies in the fit. */
  kinds: string[];
  /** What a condition adds to a genus's strength, by {@link takeoverKeys}. */
  add: Record<string, number>;
}

let cache: { root: string; file: TakeoverFile | null } | null = null;

export function clearTakeoverPowerCache(): void {
  cache = null;
}

function load(root: string): TakeoverFile | null {
  if (cache?.root === root) return cache.file;
  let file: TakeoverFile | null = null;
  try {
    const p = path.join(root, "data", "exomastery", "takeover-power.json");
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as Partial<TakeoverFile>;
      if (j.formatVersion === 1 && typeof j.pull === "number" && Array.isArray(j.kinds) && j.add && typeof j.add === "object") file = j as TakeoverFile;
    }
  } catch {
    file = null;
  }
  cache = { root, file };
  return file;
}

const band = (v: number, edges: readonly number[]) => edges.filter((e) => v >= e).length;

/** Planet class with atmosphere, as the table spells them ("hmc|carbon dioxide"). */
export function takeoverKind(scan: PlanetScan): string {
  return `${bodyFacts(scan).type ?? "?"}|${atmosphereKey(scan.AtmosphereType)}`;
}

/**
 * The table's keys for a body, each still to be prefixed with its genus (`<genus>|<key>`). The fit reads these same
 * keys from the app, so the two cannot drift apart. A fact the scan does not have gives no key.
 */
export function takeoverKeys(scan: PlanetScan, signals: number, hostStar: string | null | undefined): string[] {
  const kind = takeoverKind(scan);
  const n = Math.min(4, Math.trunc(signals));
  const keys = ["all", `kind|${kind}`, `sig|${n}`, `sig|${kind}|${n}`];
  const { SurfaceTemperature: t, SurfaceGravity: g, SurfacePressure: p } = scan;
  if (t != null && Number.isFinite(t)) keys.push(`temp|${kind}|${Math.floor(t / 10)}`);
  if (g != null && Number.isFinite(g)) keys.push(`grav|${kind}|${band(g / EARTH_G_MS2, GENUS_PRIOR_GRAVITY_BANDS_G)}`);
  if (p != null && Number.isFinite(p)) keys.push(`press|${kind}|${band(p / ATM_TO_PA, GENUS_PRIOR_PRESSURE_BANDS_ATM)}`);
  keys.push(`volc|${kind}|${volcanismKind(scan.Volcanism) === "none" ? "none" : "volc"}`);
  const star = hostStarClassKey(hostStar);
  if (star) keys.push(`star|${star}`);
  return keys;
}

/**
 * Each candidate's chance when exactly `signals` of them are present, by strength (log-odds): the weight of the line-ups
 * it is in over the weight of all of them.
 */
export function chancesForSignals(strengths: readonly number[], signals: number): number[] {
  if (signals <= 0) return strengths.map(() => 0);
  if (signals >= strengths.length) return strengths.map(() => 1);
  const mean = strengths.reduce((a, s) => a + s, 0) / strengths.length;
  const odds = strengths.map((s) => Math.exp(Math.min(30, Math.max(-30, s - mean))));
  /** By size, the summed weight of every line-up of these odds. */
  const lineUps = (os: readonly number[]): number[] => {
    const w = [1, ...new Array<number>(signals).fill(0)];
    for (const o of os) for (let k = signals; k >= 1; k--) w[k]! += o * w[k - 1]!;
    return w;
  };
  const all = lineUps(odds)[signals]!;
  return odds.map((o, i) => Math.min(1, (o * lineUps(odds.filter((_, j) => j !== i))[signals - 1]!) / all));
}

/** What this pass did to a row's genus, for its "why this chance". */
export interface TakeoverNote {
  /** Candidate genera still competing, a hidden one included, and the signals left for them. */
  candidates: number;
  signals: number;
  /** The genus's chance now and before its rivals were counted, in %. */
  now: number;
  before: number;
  /** A competing genus whose rows are not shown (Bacterium switched off). */
  hidden: string | null;
}
const notes = new WeakMap<SpeciesMatch, TakeoverNote>();
export function takeoverNote(m: SpeciesMatch): TakeoverNote | null {
  return notes.get(m) ?? null;
}

const MIN_PCT = 1;
const MAX_PCT = 99.5;
const logOdds = (p: number) => Math.log(p / (1 - p));
const pctOf = (m: SpeciesMatch) => {
  const p = m.presenceProbabilityPercent;
  return typeof p === "number" && Number.isFinite(p) ? p : 0;
};

/**
 * Before a DSS, with more candidate genera than signals: each shown genus's chance against the others.
 *
 * `asIfOn` is the same body ranked with Bacterium in the search, when its switch is off: the rows' chances are then
 * read from there, and Bacterium competes although its rows are not shown.
 */
export function applyTakeoverPower(
  matches: SpeciesMatch[],
  b: Pick<BodyExoState, "genusHints" | "biologicalSignals" | "organicGenusLocks">,
  scan: PlanetScan | null,
  ctx: Pick<SpeciesMatchContext, "parentStarType"> | null | undefined,
  db: SpeciesDatabase,
  root: string,
  asIfOn: SpeciesMatch[] | null = null,
): void {
  const signals = b.biologicalSignals;
  if (!scan || b.genusHints?.length || signals == null || !Number.isFinite(signals) || signals < 1) return;
  const file = load(root);
  if (!file) return;

  // A plant sampled here has its signal already: its genus is out of the race, and so is that signal.
  const sampledIds = new Set(collectOwnOrganicLockSpeciesIds(b.organicGenusLocks, db));
  const sampled = db.species.filter((e) => sampledIds.has(e.id));
  const sampledDirs = new Set(sampled.map((e) => e.genusDataDir));
  const left = Math.max(0, Math.trunc(signals) - signalSlots(sampled.map((entry) => ({ entry }))));

  const shown = new Map<string, SpeciesMatch[]>();
  for (const m of matches) {
    if (m.unlikely || m.entry.predictionUnsupported || sampledDirs.has(m.entry.genusDataDir)) continue;
    const rows = shown.get(m.entry.genusDataDir);
    if (rows) rows.push(m);
    else shown.set(m.entry.genusDataDir, [m]);
  }
  const kind = takeoverKind(scan);
  const fitted = file.kinds.includes(kind);
  /** A genus's chance before its rivals count: the model's own, as the fit read it; the shown one on a rare kind. */
  const modelPct = new Map<string, number>();
  const names = new Map<string, string>();
  const onById = asIfOn ? new Map(asIfOn.map((m) => [m.entry.id, m])) : null;
  for (const [dir, rows] of shown) {
    names.set(dir, rows[0]!.entry.genus);
    modelPct.set(dir, rows.reduce((a, m) => a + (onById ? pctOf(onById.get(m.entry.id) ?? m) : fitted ? (m.chanceBeforeRecal ?? pctOf(m)) : pctOf(m)), 0));
  }
  let hidden: string | null = null;
  const listed = new Set(matches.map((m) => m.entry.id));
  for (const m of asIfOn ?? []) {
    const dir = m.entry.genusDataDir;
    if (m.unlikely || listed.has(m.entry.id) || shown.has(dir) || sampledDirs.has(dir)) continue;
    hidden = m.entry.genus;
    names.set(dir, m.entry.genus);
    modelPct.set(dir, (modelPct.get(dir) ?? 0) + pctOf(m));
  }

  const dirs = [...modelPct.keys()];
  if (dirs.length <= left) return;
  const keys = takeoverKeys(scan, signals, ctx?.parentStarType);
  const strengths = dirs.map((d) => {
    const own = Math.min(0.999, Math.max(0.001, modelPct.get(d)! / 100));
    if (!fitted) return logOdds(own);
    const g = genusPriorKey(names.get(d)!);
    return (file.pull + (file.add[`${g}|pull|${kind}`] ?? 0)) * logOdds(own) + keys.reduce((a, k) => a + (file.add[`${g}|${k}`] ?? 0), 0);
  });
  const chances = chancesForSignals(strengths, left);

  dirs.forEach((dir, i) => {
    const rows = shown.get(dir);
    if (!rows) return;
    const total = rows.reduce((a, m) => a + pctOf(m), 0);
    if (!(total > 0)) return;
    const now = chances[i]! * 100;
    const note: TakeoverNote = { candidates: dirs.length, signals: left, now, before: Math.min(100, modelPct.get(dir)!), hidden };
    for (const m of rows) {
      const p = m.presenceProbabilityPercent;
      if (typeof p !== "number" || !Number.isFinite(p)) continue;
      // The model's own number stays on the row: it breaks ties in the list's order.
      m.chanceBeforeRecal ??= p;
      m.presenceProbabilityPercent = Math.round(Math.min(MAX_PCT, Math.max(MIN_PCT, (now * p) / total)) * 10) / 10;
      notes.set(m, note);
    }
  });
}
