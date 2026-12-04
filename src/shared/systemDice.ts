/**
 * A system's dice in words for the Boxels table's optional columns (owner 2026-12-01: "Birth mass / age columns"): the
 * arrival star's birth mass and how the system's age is made, from its address alone.
 *
 * Birth mass: roll 0 within the mass code's band (shared/stellarClass.ts MASS_BAND for b to e, shared/stellarTypes.ts
 * TYPED_MASS_BAND for f to h), mass code a from roll 1 (its budget rule, stellarClass `massCodeABirthMass`); what the
 * star is by now goes by its age (the Main star column). Age path (shared/bioByAgePath.ts `agePathName`): "A", the
 * age from the boxel's age window; "young", on the system's own dice; "old", the boxel's window, older.
 */
import type { MassCode } from "./boxelAdvice.js";
import { agePathName, type AgePathName } from "./bioByAgePath.js";
import { MASS_BAND } from "./stellarClass.js";
import { massCodeABirthMass } from "./stellarScoop.js";
import { TYPED_MASS_BAND } from "./stellarTypes.js";
import { systemRolls } from "./stellarPlacement.js";

export interface SystemDiceDTO {
  /** The arrival star's birth mass, solar masses. */
  birthMass: number;
  path: AgePathName;
}

/** Null for a mass code without a known band. */
export function systemDiceOf(code: string, address: bigint): SystemDiceDTO | null {
  const mc = code as MassCode;
  let units: number | null = null;
  if (mc === "a") units = massCodeABirthMass(address);
  else {
    const band = MASS_BAND[mc] ?? (TYPED_MASS_BAND as Record<string, readonly [number, number]>)[mc];
    if (band) units = band[0] + (systemRolls(address, 1)[0]! % band[1]);
  }
  if (units == null) return null;
  return { birthMass: Math.round((units / 256) * 1000) / 1000, path: agePathName(mc, address) };
}

/** The Age column's words, and its hover text. */
export const AGE_PATH_TEXT: Record<AgePathName, { short: string; title: string }> = {
  A: { short: "window", title: "Its age comes from the boxel's age window, which its systems share" },
  young: { short: "young", title: "Its age is on its own dice: a young system (its star is alive, or a T Tauri star while under 212 million years)" },
  old: { short: "old", title: "Its age is the boxel's window, made older: heavy stars are dead by now" },
};
