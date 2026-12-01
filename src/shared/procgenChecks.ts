/**
 * The procgen check file (owner, 2026-12-01, docs/plan-01122026-procgen-checks.md): every visited system, what the
 * star predictor would have shown before he arrived, why, what the star was, and the planets he saw there — the file
 * the predictor is corrected from, as the exobiology predictions are from theirs. Written by server/procgenChecks.ts
 * to `edexo-star-checks.jsonl` beside the user settings; one line per system per departure, the last line for a
 * system wins.
 */
import type { PredictedStarDTO } from "./boxel.js";
import type { StarPredictionMode } from "./starPredictions.js";

/** The format of a line; raised when a field changes meaning (2: `bodyOdds`, 2026-12-01). */
export const PROCGEN_CHECK_FORMAT = 2;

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
   * Colonia; its star is not the generator's to judge), no rule for the mass code ("rule"), past the reach ("far").
   */
  none?: "name" | "placed" | "rule" | "far";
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
  /** Where the line came from: a departure as it happened, or the pass over his journals. */
  source: "live" | "journals";
}

/** The Options line (GET /api/procgen/checks). */
export interface ProcgenChecksStatusDTO {
  mode: StarPredictionMode;
  /** Systems in the file (each once). */
  systems: number;
  /** Of them, with a prediction and a known star: judged right or wrong. */
  judged: number;
  right: number;
  /** The pass over his journals: null before it starts. */
  pass: { state: "running" | "done" | "stopped"; done: number; total: number } | null;
}
