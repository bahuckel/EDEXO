/**
 * The procgen check file (owner, 2026-12-01, plan-01122026-procgen-checks): every visited system, what the
 * star predictor would have shown before he arrived, why, what the star was, and the planets he saw there — the file
 * the predictor is corrected from, as the exobiology predictions are from theirs. Written by server/procgenChecks.ts
 * to `edexo-star-checks.jsonl` beside the user settings; one line per system per departure, the last line for a
 * system wins.
 */
import type { PredictedStarDTO } from "./boxel.js";
import type { BodyCheckOne } from "./planetOdds.js";
import type { StarPredictionMode } from "./starPredictions.js";

/** The format of a line; raised when a field changes meaning (2: `bodyOdds`, 2026-12-01; 3: `bodyCheck`, 2026-12-04). */
export const PROCGEN_CHECK_FORMAT = 3;

/** What he saw of a system's bodies, for the planet research after 1.4.2 (plan §2.5). */
export interface ProcgenBodiesSeen {
  /** The honk's body count (`FSSDiscoveryScan` BodyCount: stars, planets and moons); null without a honk. */
  honk: number | null;
  /** Bodies with a scan record (his own scans and the ones his tools filled in). */
  scanned: number;
  /** Scanned stars by the game's StarType ("K", "M", "DA", "N" …), the arrival star with them. */
  stars: Record<string, number>;
  /** Scanned planets and moons by the game's PlanetClass ("Icy body", "Sudarsky class I gas giant" …). */
  planets: Record<string, number>;
  landable: number;
  terraformable: number;
  /** Bodies with rings (belts of stars included). */
  ringed: number;
  /** Bodies with biological signals, and their signals in all. */
  bioBodies: number;
  bio: number;
  /** Geological signals in all. */
  geo: number;
}

/** The arrival star as he saw it. */
export interface ProcgenRealStar {
  /** The class the jump named (`StartJump` / `FSDTarget` StarClass); null when no line named it. */
  jumpClass: string | null;
  /** His scan of the arrival star; null when he did not scan it. */
  scan: {
    starType: string;
    subclass: number | null;
    luminosity: string | null;
    stellarMass: number | null;
    ageMy: number | null;
    temperature: number | null;
    radius: number | null;
  } | null;
}

export interface ProcgenCheckRecord {
  v: number;
  /** When the line was written (ISO). */
  at: string;
  /** EDEXO's version that wrote it: the rules of that version made the prediction. */
  app: string;
  system: string;
  /** The SystemAddress (id64), as text. */
  id64: string;
  /** When he arrived there last (ISO), from the journals. */
  visitedAt: string | null;
  /** The boxel ("Phraa Blao ED-Q d6") and the system's number in it; null for a name that is not a procedural one. */
  boxel: string | null;
  n: number | null;
  massCode: string | null;
  /** What the app would have shown before he arrived (his scan of the star and its known main star left out). */
  predicted: PredictedStarDTO | null;
  /** The prediction as the Boxels screen shows it, and its hover text: why it said what it said. */
  shown: string | null;
  why: string | null;
  /**
   * No prediction: not a procedural name ("name"), a system Frontier placed and populated ("placed": the Bubble,
   * Colonia; its star is not the generator's to judge), no rule for the mass code ("rule"), past the reach ("far"), a
   * boxel in the Bubble ("bubble": left out on purpose, owner 2026-12-04, shared/bubble.ts).
   */
  none?: "name" | "placed" | "rule" | "far" | "bubble";
  real: ProcgenRealStar;
  /** The star in the prediction's own words (class, "small", "giant", "neutron" …). */
  realAs: string | null;
  realFrom: "scan" | "jump" | null;
  verdict: "right" | "wrong" | "unknown" | "none";
  /**
   * Counted right by the letter (owner 2026-12-01), but the star is not the one the system's dice made (its mass is
   * not their birth mass): the dice did not hold there, which the corrections need to know.
   */
  diceOff?: true;
  /** His scans of the boxel's other arrival stars, and other main stars known there, the prediction stood on. */
  evidence: { scans: number; known: number };
  bodies: ProcgenBodiesSeen;
  /**
   * What its dice said it likely holds (shared/planetOdds.ts), to set against `bodies`: the mean body count, gas giant
   * share, landable count and Earth-like / water / ammonia share of systems with its dice; null for a name that is not
   * a procedural one or a mass code not measured.
   */
  bodyOdds?: {
    bodies: number;
    gasGiantShare: number;
    landable: number;
    valuableShare: number;
    path: "A" | "B";
    richness: number;
  } | null;
  /**
   * The body count judged (plan-1.4.5 §1; shared/planetOdds.ts checkBoxelBodies): its dice alone and what the
   * Boxels table shows for it unscanned (planets or none by its main star, sharpened by the boxel's other systems he
   * scanned whole, never by itself), against its honk. Null when he did not scan it whole, or it has no odds. Present
   * (null or not) on every line since format 3: a line without it is checked again once.
   */
  bodyCheck?: BodyCheckOne | null;
  /** Where the line came from: a departure as it happened, or the pass over his journals. */
  source: "live" | "journals";
}

/** What a prediction's age stands on that counts as known (shared/boxel.ts PredictedStarDTO `aged`). */
const AGE_KNOWN = new Set(["dice", "base", "kind", "near", "place"]);

/** Under this share of "still itself", an answer whose age is not known is a guess ("A?"). */
export const AGE_GUESS_BELOW = 0.95;

/**
 * Whether a prediction guessed at the system's age (plan-1.4.5 §2): no stage told, its age from nothing but
 * the height's windows or from nothing at all, and the star often no longer itself at such ages (alive under
 * {@link AGE_GUESS_BELOW}). A plain main-sequence class that is nearly always still itself is not a guess. Read off a
 * file line without parsing it (the fields are only in `predicted`).
 */
export function predictionAgeUnknown(line: string): boolean {
  if (line.includes('"stage":"')) return false;
  const aged = /"aged":"(\w+)"/.exec(line)?.[1];
  if (aged && AGE_KNOWN.has(aged)) return false;
  const alive = /"alive":([\d.]+)/.exec(line)?.[1];
  return alive != null && Number(alive) < AGE_GUESS_BELOW;
}

/** How the predictions of one kind of star did: the likeliest type the app named, against the star he found. */
export interface ProcgenKindScore {
  /** The prediction's stage ("blackHole", "tTauri" …) or, for a star on the main sequence, its class ("K"). */
  kind: string;
  judged: number;
  right: number;
  /** The chance the app gave them, on average (0 to 1). */
  said: number;
}

/** The kind and chance a line of the check file predicted, read without parsing it; null with no prediction. */
export function predictedKindOf(line: string): { kind: string; said: number } | null {
  const at = line.indexOf('"predicted":{');
  const m = at < 0 ? null : /^"predicted":\{"cls":"([^"]+)"[^[{}]*?"right":([\d.]+)/.exec(line.slice(at, at + 400));
  if (!m) return null;
  const stage = /^[^[{}]*"stage":"(\w+)"/.exec(line.slice(at + 13, at + 900))?.[1];
  return { kind: stage ?? m[1]!, said: Number(m[2]) };
}

/** The Options line and Statistics → Predictions (GET /api/procgen/checks). */
export interface ProcgenChecksStatusDTO {
  mode: StarPredictionMode;
  /** Systems in the file (each once). */
  systems: number;
  /** Of them, with a prediction and a known star: judged right or wrong. */
  judged: number;
  right: number;
  /**
   * Of the judged, those whose age the prediction guessed at (plan-1.4.5 §2; predictionAgeUnknown): no window
   * from his scans, its own dice or the boxel's kind, and a star often dead by such ages ("A?"). The score tells them
   * apart.
   */
  ageUnknown?: { judged: number; right: number };
  /** The judged by the kind of star predicted, most often predicted first. */
  kinds?: ProcgenKindScore[];
  /** The pass over his journals: null before it starts. */
  pass: { state: "running" | "done" | "stopped"; done: number; total: number } | null;
}
