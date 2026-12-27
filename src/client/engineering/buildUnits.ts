/**
 * A pasted build in the game's own units and names. SLEF is the journal's Loadout, where a percentage is written as one
 * (a shield booster's 4 % is 4, engineered 50.696), and so do EDSY and Inara. Coriolis writes its own fractions
 * instead (0.04 and 0.50696), and has names of its own for the blueprints several modules share. Taken as they stand
 * its boosts and resistances came to almost nothing: 3 MJ of shields and 5 m/s.
 *
 * Told by the numbers, not by the app's name, so a Coriolis that writes percentages one day is read as it stands: no
 * stock module in the game has values as small as the fractions are.
 */
import type { EngModifier } from "@shared/engineeringState";
import type { PlanBuild, PlanModule } from "./planImport";

/** Resistances: from 0.5 % (hull reinforcements) to 75 %, so 0.005 to 0.75 as fractions. */
const RESISTANCE = /^(Kinetic|Thermic|Explosive|Caustic)Resistance$/;
/** The other percentages, each with a number between its largest stock fraction and its smallest stock percentage. */
const PERCENT: Record<string, number> = {
  DefenceModifierHealthMultiplier: 10, // armour: 80 to 250 %
  DefenceModifierShieldMultiplier: 1, // shield boosters: 4 to 20 %
  ShieldGenStrength: 10, // shield generators: 80 to 150 %
  ShieldGenMinStrength: 10,
  ShieldGenMaxStrength: 10,
  EngineOptPerformance: 10, // thrusters: 100 or 115 %
  EngineMinPerformance: 10,
  EngineMaxPerformance: 10,
  ModuleDefenceAbsorption: 1, // module reinforcements: 30 or 60 %
};

const isPercent = (label: string): boolean => label in PERCENT || RESISTANCE.test(label);

/** What a value's stock number says: a fraction, a percentage, or nothing (0, or a size both can have). */
function unitOf(m: EngModifier): "fraction" | "percent" | null {
  const stock = Math.abs(m.original ?? 0);
  if (!stock) return null;
  const between = PERCENT[m.label];
  if (between != null) return stock < between ? "fraction" : "percent";
  return stock < 0.5 ? "fraction" : stock >= 1 ? "percent" : null;
}

function inFractions(build: PlanBuild): boolean {
  const values = build.modules.flatMap((m) => m.engineering?.modifiers.filter((x) => isPercent(x.label)) ?? []);
  const units = values.map(unitOf);
  if (units.includes("percent")) return false;
  if (units.includes("fraction")) return true;
  // Only values whose stock number is 0 (a booster with more resistance): Coriolis's, none of them reaching 1.
  return /coriolis/i.test(build.from) && values.some((x) => x.value) && values.every((x) => Math.abs(x.value ?? 0) < 1);
}

/** To six decimals, as the exports round: 0.50696 is 50.696, not 50.69599999999999. */
const times100 = (v: number | null): number | null => (v == null ? null : Math.round(v * 1e8) / 1e6 + 0);

/** Coriolis's names by module for the blueprints the game (and EDSY) has under one name for all of them. */
const SHARED = /^(?:AFM|CollectionLimpet|FuelScoop|FuelTransferLimpet|HatchBreakerLimpet|LifeSupport|ProspectingLimpet|Refineries)_(LightWeight|Reinforced|Shielded)$/i;
const gameName = (blueprint: string): string => blueprint.replace(SHARED, "Misc_$1").replace(/^Scanner_(LongRange|WideAngle)$/i, "Sensor_$1");

/** The build in the game's units and names; one that is in them already comes back as it is. */
export function inGameUnits(build: PlanBuild): PlanBuild {
  const fractions = inFractions(build);
  if (!fractions && !build.modules.some((m) => m.engineering && gameName(m.engineering.blueprint) !== m.engineering.blueprint)) return build;
  const modules = build.modules.map((m): PlanModule => {
    const e = m.engineering;
    if (!e) return m;
    const modifiers = fractions ? e.modifiers.map((x) => (isPercent(x.label) ? { ...x, value: times100(x.value), original: times100(x.original) } : x)) : e.modifiers;
    return { ...m, engineering: { ...e, blueprint: gameName(e.blueprint), modifiers } };
  });
  return { ...build, modules };
}
