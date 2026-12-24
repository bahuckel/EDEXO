/**
 * Why this chance: the facts behind a candidate row's number, for the [?] beside it (plan 1.7,
 * 2026-10-11).
 *
 * The number comes from a chain (the ranking model, the genus prior, the measured odds, the fitted
 * which-of-the-genus tables for eight genera, the genus model), and a raw term of it — a log-probability — means
 * nothing to a reader. What does: how often this genus grows on bodies like this one, what about this body
 * speaks for or against the genus (genusModel.ts: against the usual value on such bodies), how this species
 * compares with the others of its genus on this body field by field, a measured rate where one applies,
 * and how often it has been logged in the region. Each line carries the nudge it gives where there is
 * one (log-odds, + for and − against).
 *
 * Read only, after the ranking: nothing here changes a number. Body tab only (snapshot.ts), so the
 * backlog and the system map pay nothing for it.
 */
import type { BodyExoState, ExplorationScanRecord, PlanetScan, SpeciesMatch } from "../shared/types.js";
import type { CandidateInputs } from "./candidatePipeline.js";
import {
  GENUS_PRIOR_GRAVITY_BANDS_G,
  GENUS_PRIOR_PRESSURE_BANDS_ATM,
  genusPriorBaseline,
  genusPriorFor,
  genusPriorKey,
} from "./genusPrior.js";
import { calibrationLine } from "./chanceCalibration.js";
import { DSS_MIN_PCT } from "./chanceRecalibration.js";
import { measuredOddsNote } from "./measuredOdds.js";
import { regionalSpeciesCount } from "./regionSpeciesData.js";
import { REGION_PRIOR_WEIGHT, speciesLogScore, TERM_DAMPING } from "./speciesLikelihood.js";
import { valueForNumericPath, valueForCategoricalPath } from "./exomasteryBodyValues.js";
import { splitColumnLabel, splitContributions, splitFacts, type SplitInputs } from "./speciesSplit.js";
import { genusModelReasons } from "./genusModel.js";
import { takeoverNote, type TakeoverNote } from "./takeoverPower.js";

export type ChanceWhyLine = NonNullable<SpeciesMatch["chanceWhy"]>[number];

/** Smallest nudge worth a line: a fifth of a log-odds unit, about ×1.2. */
const MIN_NUDGE = 0.2;
const MAX_FIELD_LINES = 3;

/** The model's fields a reader can act on; orbital angles and bookkeeping are scored but say nothing. */
const FIELD_WORDS: [RegExp, string, string, number][] = [
  [/surfacetemperature/i, "temperature", "K", 0],
  [/\.gravity$/i, "gravity", "g", 2],
  [/surfacepressure/i, "pressure", "atm", 4],
  [/distancetoarrival/i, "distance from arrival", "Ls", 0],
  [/earthmasses/i, "mass", "EM", 3],
  [/\.radius$/i, "radius", "km", 0],
  [/semimajoraxis/i, "orbit", "AU", 3],
  [/orbitalperiod/i, "orbital period", "d", 1],
  [/orbitaleccentricity/i, "eccentricity", "", 3],
  [/orbitalinclination/i, "inclination", "°", 1],
  [/rotationalperiod$/i, "rotation", "d", 1],
  [/solidcomposition\.(\w+)/i, "$1 in the crust", "%", 1],
  [/materials\.(\w+)/i, "$1", "%", 2],
];
const CAT_WORDS: [RegExp, string][] = [
  [/body\.subtype/i, "planet class"],
  [/volcanismtype/i, "volcanism"],
  [/atmospheretype/i, "atmosphere"],
  [/terraformingstate/i, "terraforming"],
  [/tidallylocked/i, "tidal lock"],
  [/host_star_spectral_primary/i, "host star"],
  [/system_primary_spectral/i, "main star"],
];

function fieldLabel(path: string, scan: PlanetScan, rec: ExplorationScanRecord | null): string | null {
  if (path === "body.atmosphereComposition") return "the gases in the air";
  for (const [re, words, unit, digits] of FIELD_WORDS) {
    const m = re.exec(path);
    if (!m) continue;
    const name = words.replace("$1", (m[1] ?? "").toLowerCase());
    const v = valueForNumericPath(path, scan, rec);
    return v == null ? name : `${name} ${v.toFixed(digits)}${unit ? (unit === "°" ? unit : ` ${unit}`) : ""}`;
  }
  for (const [re, words] of CAT_WORDS) {
    if (!re.test(path)) continue;
    const v = valueForCategoricalPath(path, scan, rec);
    return v ? `${words}: ${v}` : words;
  }
  return null;
}

/** "0.005–0.01 atm" for a band index of {@link GENUS_PRIOR_PRESSURE_BANDS_ATM} (and the gravity bands, in g). */
function bandWords(b: string | undefined, edges: readonly number[], unit: string): string | null {
  const i = Number(b);
  if (b == null || !Number.isInteger(i)) return null;
  if (i <= 0) return `under ${edges[0]} ${unit}`;
  if (i >= edges.length) return `${edges[edges.length - 1]} ${unit} and up`;
  return `${edges[i - 1]}–${edges[i]} ${unit}`;
}

/** One genus's cell of the genus prior, as words: "HMC · 1 signal · carbon dioxide · 180–199 K · K star". */
function cellWords(cell: string): string {
  const all = cell.split("|");
  // The pressure / gravity cells carry two more fields after the temperature band (genusPriorCells); P0v and L0v
  // keep the volcanism without the star (1.4.8).
  const pg = all[0] === "P0" || all[0] === "P1" || all[0] === "P0v";
  const [level, type, n, atmo, temp] = all;
  const [star, volc] =
    all[0] === "P0v" ? [undefined, all[7]] : all[0] === "L0v" ? [undefined, all[5]] : pg ? [all[7], all[8]] : [all[5], all[6]];
  const parts: string[] = [];
  if (level === "L5") return `bodies with ${type} signal${type === "1" ? "" : "s"}`;
  if (type) parts.push(type === "hmc" ? "HMC" : type);
  if (n) parts.push(`${n} signal${n === "1" ? "" : "s"}`);
  if (atmo) parts.push(atmo === "none" ? "no atmosphere" : atmo);
  if (temp && temp !== "?") parts.push(`${Number(temp) * 20}–${Number(temp) * 20 + 19} K`);
  if (pg) {
    const pw = bandWords(all[5], GENUS_PRIOR_PRESSURE_BANDS_ATM, "atm");
    const gw = bandWords(all[6], GENUS_PRIOR_GRAVITY_BANDS_G, "g");
    if (pw) parts.push(pw);
    if (gw) parts.push(gw);
  }
  if (star && star !== "?") parts.push(`${star} star`);
  if (volc) parts.push(volc === "none" ? "no volcanism" : volc);
  return parts.join(" · ");
}

/**
 * Within the genus: each shown row's fields against the mean of the genus's shown rows on this body,
 * strongest first. From the fitted table for a split genus, else from the ranking model's own terms
 * (damped as the model damps them, so the nudges are on the scale of the chance).
 */
function withinGenus(
  rows: SpeciesMatch[],
  genus: string,
  inputs: CandidateInputs & { scan: PlanetScan },
  splitIn: SplitInputs | null,
  root: string,
): Map<string, ChanceWhyLine[]> {
  const out = new Map<string, ChanceWhyLine[]>();
  if (rows.length < 2) return out;
  let per: Map<string, Map<string, number>> | null = null;
  let label: (key: string) => string | null;
  if (splitIn) {
    const contrib = splitContributions(root, genus, splitFacts(splitIn));
    if (contrib) {
      per = new Map(rows.map((m) => [m.entry.id, contrib.get(m.entry.id) ?? new Map()]));
      label = (col) => splitColumnLabel(root, col);
    }
  }
  if (!per) {
    per = new Map();
    for (const m of rows) {
      const terms = new Map<string, number>();
      speciesLogScore(m.entry, inputs.scan, inputs.rec, inputs.journalHost, {
        root,
        onTerm: (path, lp) => terms.set(path, (terms.get(path) ?? 0) + TERM_DAMPING * lp),
      });
      per.set(m.entry.id, terms);
    }
    label = (path) => fieldLabel(path, inputs.scan, inputs.rec);
  }
  const keys = new Set<string>();
  for (const t of per.values()) for (const k of t.keys()) keys.add(k);
  for (const m of rows) {
    const mine = per.get(m.entry.id)!;
    const lines: ChanceWhyLine[] = [];
    for (const k of keys) {
      let sum = 0;
      for (const t of per.values()) sum += t.get(k) ?? 0;
      const nudge = (mine.get(k) ?? 0) - sum / per.size;
      if (Math.abs(nudge) < MIN_NUDGE) continue;
      const words = label!(k);
      if (!words) continue;
      lines.push({ label: words, weight: Math.round(nudge * 10) / 10, kind: "field" });
    }
    lines.sort((a, b) => Math.abs(b.weight!) - Math.abs(a.weight!));
    out.set(m.entry.id, lines.slice(0, MAX_FIELD_LINES));
  }
  return out;
}

/**
 * What the region prior moved each row by, against the genus's other rows: the prior with the region (as
 * presenceFloors ranks) minus the prior without it, centred like the field nudges. The [?] panel listed the region
 * with no weight, so a row lifted or sunk by it read as unexplained (review 2026-11-07 B13).
 */
function regionNudges(rows: SpeciesMatch[], inputs: CandidateInputs & { scan: PlanetScan }, root: string): Map<string, number> {
  const out = new Map<string, number>();
  const regionIndex = inputs.ctx.regionIndex;
  if (regionIndex == null || rows.length < 2) return out;
  const moved = new Map<string, number>();
  for (const m of rows) {
    const withRegion = speciesLogScore(m.entry, inputs.scan, inputs.rec, inputs.journalHost, {
      root,
      regionPrior: true,
      regionIndex,
      regionPriorWeight: REGION_PRIOR_WEIGHT,
    });
    const without = speciesLogScore(m.entry, inputs.scan, inputs.rec, inputs.journalHost, { root });
    if (withRegion && without) moved.set(m.entry.id, withRegion.logPrior - without.logPrior);
  }
  if (moved.size < 2) return out;
  let sum = 0;
  for (const v of moved.values()) sum += v;
  const mean = sum / moved.size;
  for (const [id, v] of moved) if (Math.abs(v - mean) >= MIN_NUDGE) out.set(id, Math.round((v - mean) * 10) / 10);
  return out;
}

const shortPct = (p: number) => `${p.toFixed(p < 10 ? 1 : 0)} %`;

/** How often the genus gets a signal here against its rivals, and its own chance before they were counted. */
function takeoverLine(genus: string, t: TakeoverNote): string {
  if (t.candidates <= t.signals) {
    return `${t.candidates} ${t.candidates === 1 ? "genus" : "genera"} for ${t.signals} signal${t.signals === 1 ? "" : "s"}: with a signal for every candidate, each one is here`;
  }
  return (
    `${t.candidates} genera compete for ${t.signals} signal${t.signals === 1 ? "" : "s"}: against these rivals ` +
    `${genus} gets one ${shortPct(t.now)} of the time, ${shortPct(t.before)} without counting them (DSS lists, Spansh dump)`
  );
}

export function explainChances(
  matches: SpeciesMatch[],
  b: BodyExoState,
  inputs: CandidateInputs,
  root: string,
  opts: {
    splitGenera: ReadonlySet<string>;
    splitInputs: SplitInputs | null;
    /** What the genus model read (candidatePipeline.ts genusFactsFor); absent where it had no say. */
    genusFacts?: Readonly<Record<string, number>> | null;
  },
): void {
  const scan = inputs.scan;
  if (!scan) return;
  const withScan = inputs as CandidateInputs & { scan: PlanetScan };
  const shown = matches.filter((m) => !m.unlikely || m.sampledHere);
  const byGenus = new Map<string, SpeciesMatch[]>();
  for (const m of shown) byGenus.set(m.entry.genus, [...(byGenus.get(m.entry.genus) ?? []), m]);

  // Before a DSS: how often the genus grows on bodies like this one, against any body with this count.
  const signals = b.biologicalSignals;
  const prior =
    !b.genusHints?.length && signals != null && signals >= 1 ? genusPriorFor(root, scan, signals, inputs.ctx.parentStarType) : null;
  const base = prior && signals != null ? genusPriorBaseline(root, signals) : null;

  for (const [genus, rows] of byGenus) {
    const split = opts.splitGenera.has(genus) ? opts.splitInputs : null;
    const fields = withinGenus(rows, genus, withScan, split, root);
    const byRegion = regionNudges(rows, withScan, root);
    const race = rows.map((m) => takeoverNote(m)).find((t) => t != null);
    // Certain with a signal for every candidate: nothing about the body decided it.
    const reasons = opts.genusFacts && race && race.candidates > race.signals ? genusModelReasons(root, genus, opts.genusFacts) : [];
    for (const m of rows) {
      const lines: ChanceWhyLine[] = [];
      if (prior) {
        const k = genusPriorKey(genus);
        const p = prior.p[k] ?? 0;
        const p0 = base?.[k];
        const nudge = p0 && p0 > 0 && p > 0 ? Math.round(Math.log(p / p0) * 10) / 10 : null;
        lines.push({
          label: `${genus} is on ${(p * 100).toFixed(p < 0.1 ? 1 : 0)} % of ${prior.n.toLocaleString("en-US")} bodies like this (${cellWords(prior.cell)}; Spansh dump)`,
          weight: nudge,
          kind: "genus",
        });
      }
      lines.push(...reasons.map((r) => ({ ...r, kind: "genus" as const })));
      const measured = measuredOddsNote(m, scan, inputs.ctx.systemMainStarClass ?? null);
      if (measured) lines.push({ label: measured, weight: null, kind: "measured" });
      lines.push(...(fields.get(m.entry.id) ?? []));
      const regional = regionalSpeciesCount(root, inputs.ctx.regionIndex, m.entry.id);
      if (regional != null && inputs.ctx.regionName) {
        lines.push({
          label: `logged in ${regional.toLocaleString("en-US")} system${regional === 1 ? "" : "s"} of ${inputs.ctx.regionName} (EDAstro codex)`,
          weight: byRegion.get(m.entry.id) ?? null,
          kind: "region",
        });
      }
      // How often rows at this chance came true (1.2.19, F3): the trust in the number, not a reason for it.
      // Judged on the chance as shown: the table was built on the corrected chances (chanceCalibration.ts); a corrected
      // row says what it was (chanceRecalibration.ts, 2026-11-02).
      if (m.chanceBeforeSample !== undefined) {
        const before = m.chanceBeforeSample;
        const said = before == null ? "" : `; without that the app gives it ${shortPct(before)}`;
        lines.push({ label: `you sampled it on this body${said}`, weight: null, kind: "calibration" });
        m.chanceWhy = lines;
        continue;
      }
      const takeover = takeoverNote(m);
      if (takeover) {
        // The bands below were measured on the chances without the rivals: they say nothing about this one.
        lines.push({ label: takeoverLine(genus, takeover), weight: null, kind: "calibration" });
        m.chanceWhy = lines;
        continue;
      }
      const before = m.chanceBeforeRecal;
      const calibration = calibrationLine(root, genus, m.presenceProbabilityPercent, !!b.genusHints?.length);
      if (before != null && b.genusHints?.length && m.presenceProbabilityPercent === DSS_MIN_PCT && before < DSS_MIN_PCT) {
        // The floor after a DSS (chanceRecalibration.ts floorAfterDss, owner 2026-12-15): its own measure, not a band's.
        lines.push({
          label: `raised from ${before.toFixed(1)} % to ${DSS_MIN_PCT} %: after a DSS, rows under 1 % came true 0.3 % of the time (10 of 3,216, EDDN year)`,
          weight: null,
          kind: "calibration",
        });
      } else if (before != null && m.presenceProbabilityPercent != null) {
        const said = `corrected from ${before.toFixed(before < 10 ? 1 : 0)} % to ${m.presenceProbabilityPercent.toFixed(m.presenceProbabilityPercent < 10 ? 1 : 0)} %`;
        lines.push({ label: calibration ? `${said}: ${calibration}` : `${said}, to how often such ${genus} rows came true (EDDN year)`, weight: null, kind: "calibration" });
      } else if (calibration) lines.push({ label: calibration, weight: null, kind: "calibration" });
      if (lines.length) m.chanceWhy = lines;
    }
  }
}
