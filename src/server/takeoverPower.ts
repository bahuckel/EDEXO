/**
 * More candidate genera than FSS signals: who gets them (owner: "how many times does Aurasus win over Tectonicas when
 * they are fighting for only 1 signal ... for every pair that shares conditions").
 *
 * The passes before this one judge a genus against bodies like this one, but not against the other candidates on this
 * body: the chances of a one-signal body could add up to 111 %. A DSS names one genus per signal, so exactly as many
 * genera are present as there are signals. genusModel.ts says how likely each genus is on this body by itself; here the
 * log-odds of all candidates move by one common step until the chances add up to the signals left.
 *
 * On systems the model never saw, the error (Brier) of the genus chances is 0.040, where the app without the model had
 * 0.063, and the genera with the best chances are the right ones 96.0 instead of 93.9 % of the time
 * (docs/perf/1.4.10/genus/judge.py).
 *
 * With a signal for every candidate each of them is there: true for 99.95 % of 98,925 such rows.
 *
 * A genus the model puts under {@link GENUS_FLOOR_PCT} goes to the unlikely list. Nothing else about which rows show
 * changes here, a genus's species keep their shares of it, and no row left in the list goes under 1 %. A body without a
 * signal count or with a DSS is left alone. A genus the model does not have goes by the chance the passes before gave it.
 */
import type { BodyExoState, SpeciesDatabase, SpeciesMatch } from "../shared/types.js";
import { genusModelLogOdds } from "./genusModel.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { signalSlots, twinGenusRows } from "./presenceFloors.js";

/** Each candidate's chance when `signals` of them are present: its own log-odds, all moved by the same step. */
export function chancesForSignals(logOdds: readonly number[], signals: number): number[] {
  if (signals <= 0) return logOdds.map(() => 0);
  if (signals >= logOdds.length) return logOdds.map(() => 1);
  const at = (step: number) => logOdds.map((s) => 1 / (1 + Math.exp(-(s + step))));
  let lo = -Math.max(...logOdds) - 40;
  let hi = -Math.min(...logOdds) + 40;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid).reduce((a, p) => a + p, 0) > signals) hi = mid;
    else lo = mid;
  }
  return at((lo + hi) / 2);
}

/** What this pass did to a row's genus, for its "why this chance". */
export interface TakeoverNote {
  /** Candidate genera still competing, and the signals left for them. */
  candidates: number;
  signals: number;
  /** The genus's chance now and before its rivals were counted, in %. */
  now: number;
  before: number;
}
const notes = new WeakMap<SpeciesMatch, TakeoverNote>();
export function takeoverNote(m: SpeciesMatch): TakeoverNote | null {
  return notes.get(m) ?? null;
}

/**
 * How likely a genus has to be to stay in the list before a DSS, in % (owner, 2026-12-24).
 *
 * Through the app with a fit that never saw these systems (docs/perf/1.4.10/genus/floor.py): of 46,730 mapped bodies'
 * wrong genera 15 % leave the list, and 5 of 120,177 real ones with them. Of a year of plants logged on EDDN 9 of 762,943
 * leave it, and 13 % of the wrong rows (Aleoida laminiae and Fonticulua digitos, seven of the nine).
 *
 * The chances add up to the signals, so what stays is never fewer genera than signals.
 */
export const GENUS_FLOOR_PCT = 0.2;
const MIN_PCT = 1;
const MAX_PCT = 99.5;
const logOdds = (p: number) => Math.log(p / (1 - p));
const pctOf = (m: SpeciesMatch) => {
  const p = m.presenceProbabilityPercent;
  return typeof p === "number" && Number.isFinite(p) ? p : 0;
};

/** Before a DSS: each shown genus's chance on this body (`facts`, genusModel.ts) against the other candidates. */
export function applyTakeoverPower(
  matches: SpeciesMatch[],
  b: Pick<BodyExoState, "genusHints" | "siblingGenusHints" | "biologicalSignals" | "organicGenusLocks">,
  facts: Readonly<Record<string, number>> | null,
  db: SpeciesDatabase,
  root: string,
): void {
  const signals = b.biologicalSignals;
  if (!facts || b.genusHints?.length || signals == null || !Number.isFinite(signals) || signals < 1) return;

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
  const dirs = [...shown.keys()];
  const byModel = dirs.map((dir) => genusModelLogOdds(root, shown.get(dir)![0]!.entry.genus, facts));
  /** A genus's chance before its rivals count. */
  const alone = dirs.map((dir, i) => {
    const said = shown.get(dir)!.reduce((a, m) => a + pctOf(m), 0) / 100;
    return byModel[i] ?? logOdds(Math.min(0.999, Math.max(0.001, said)));
  });
  const chances = chancesForSignals(alone, left);
  // With every signal sampled nothing is left to share out: a rival at 0 % says that, not what the body is like.
  const named = new Set([...twinGenusRows(matches, b)].map((m) => m.entry.genusDataDir));
  const under = dirs.map((dir, i) => left > 0 && byModel[i] != null && chances[i]! * 100 < GENUS_FLOOR_PCT && !named.has(dir));
  const candidates = under.filter((u) => !u).length;

  dirs.forEach((dir, i) => {
    const rows = shown.get(dir)!;
    const total = rows.reduce((a, m) => a + pctOf(m), 0);
    const now = chances[i]! * 100;
    if (under[i]) {
      for (const m of rows) {
        m.unlikely = true;
        m.presenceProbabilityPercent = Math.max(0.1, Math.round(now * 10) / 10);
        m.unlikelyReasons = [
          ...(m.unlikelyReasons ?? []),
          {
            field: "Chance here",
            detail:
              `${m.entry.genus} has under ${GENUS_FLOOR_PCT} % here against the other genera, going by the DSS lists of 2.8 million ` +
              `mapped bodies. Listed as a low-probability find rather than excluded.`,
          },
        ];
      }
      return;
    }
    if (!(total > 0)) return;
    const note: TakeoverNote = { candidates, signals: left, now, before: 100 / (1 + Math.exp(-alone[i]!)) };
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
