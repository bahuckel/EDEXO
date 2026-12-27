/**
 * The next jump's dice on the HUD (owner 2026-12-10, plan-1.4.6 §89: "Dice columns from boxel menu available as a
 * additional sub-option for the next system I have a jump planned to. (age/expected planet count/metallicity/birth
 * mass) - displayed in 2x2 grid under the current route"). Real values first, the dice as the backup (owner: "Real
 * first. Dice backup"), each cell saying which it is.
 */

/**
 * Where a cell's value comes from: his own journals, other commanders' data (Spansh's copy of a system he looked up;
 * EDEXO-API's once it is online, plan-1.4.6 §90/§91), the boxel's read metallicity, or the system's dice.
 */
import type { RankBand } from "./galacticRanks.js";

export type NextJumpDiceSource = "scan" | "honk" | "others" | "boxel" | "dice" | "list";

export interface NextJumpDiceCell {
  /** What the cell shows ("4,210 My", "≈ 16 · 28 % none", "High", "1.19 M☉"). */
  text: string;
  /** The hover text: what the value is and where it comes from. */
  title: string;
  from: NextJumpDiceSource;
  /**
   * Where the value sits in the galaxy's spread (shared/galacticRanks.ts): age and birth mass with a number. A dice
   * age path (window / young / old) has no number: none.
   */
  band?: RankBand;
}

/** What `/api/hud/next-dice` answers for one system. Null cells: nothing known and no dice to fall back on. */
export interface NextJumpDiceDTO {
  system: string;
  /** False for a hand-named or catalogue system, or a boxel whose place is not known: no dice, real values only. */
  dice: boolean;
  age: NextJumpDiceCell | null;
  bodies: NextJumpDiceCell | null;
  metal: NextJumpDiceCell | null;
  birthMass: NextJumpDiceCell | null;
  /**
   * A planetary nebula (shared/planetaryNebula.ts): known (EDAstro's list, from "list") or possible (the arrival
   * star's age, from "scan" / "others"; with no age known, the system's dice, from "dice"); null when none of them.
   * Absent from an older server.
   */
  nebula?: NextJumpDiceCell | null;
  /**
   * How often a system like it holds biology, and an Earth-like, water or ammonia world (shared/systemHolds.ts): by its
   * main star, the boxel's metallicity and its dice, and by its body count once a honk has it. Null once every body of
   * it is scanned, or without dice. Absent from an older server.
   */
  biology?: NextJumpDiceCell | null;
  worlds?: NextJumpDiceCell | null;
  /** Stratum Tectonicas, the same way: only where one system in ten or more like it holds it. */
  tectonicas?: NextJumpDiceCell | null;
}
