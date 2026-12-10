/**
 * The next jump's dice on the HUD (owner 2026-12-10, plan-1.4.6 §89: "Dice columns from boxel menu available as a
 * additional sub-option for the next system I have a jump planned to. (age/expected planet count/metallicity/birth
 * mass) - displayed in 2x2 grid under the current route"). Real values first, the dice as the backup (owner: "Real
 * first. Dice backup"), each cell saying which it is.
 */

/** Where a cell's value comes from: his own journals, the boxel's read metallicity, or the system's dice. */
export type NextJumpDiceSource = "scan" | "honk" | "boxel" | "dice";

export interface NextJumpDiceCell {
  /** What the cell shows ("4,210 My", "≈ 10", "High", "1.19 M☉"). */
  text: string;
  /** The hover text: what the value is and where it comes from. */
  title: string;
  from: NextJumpDiceSource;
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
}
