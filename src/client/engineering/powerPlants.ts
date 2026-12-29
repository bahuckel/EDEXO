/**
 * Every power plant a ship can take, with what it gives as bought and engineered to the top grade (the game's rules,
 * shared/engineeringMath.ts), for the plants' table of the Power panel. Pure.
 */
import { engineeredModifiers } from "@shared/engineeringMath";
import { powerPlantSize } from "@shared/shipSlots";
import { moduleAttrs, plantOutput, type ShipStatsData, type StatModule } from "@shared/shipStats";
import { itemName, type EngData } from "./engData";

export interface PlantVariant {
  key: string;
  label: string;
  blueprint: string | null;
  effect: string | null;
}

export const PLANT_VARIANTS: readonly PlantVariant[] = [
  { key: "stock", label: "As bought", blueprint: null, effect: null },
  { key: "stealth", label: "Low Emissions G5", blueprint: "PowerPlant_Stealth", effect: null },
  { key: "armoured", label: "Armoured G5", blueprint: "PowerPlant_Armoured", effect: null },
  { key: "boosted", label: "Overcharged G5", blueprint: "PowerPlant_Boosted", effect: null },
  { key: "monstered", label: "Overcharged G5, Monstered", blueprint: "PowerPlant_Boosted", effect: "special_powerplant_highcharge" },
];

/** The plants sold already engineered for Merc Coin, as rows of their own. */
const MERC: Record<string, string> = { int_powerplant_size5_class5: "PowerPlant_HeatEfficientS5C5", int_powerplant_size6_class5: "PowerPlant_HeatEfficientS6C5" };

export interface PlantRow {
  key: string;
  item: string;
  name: string;
  size: number;
  mass: number;
  /** MW by variant, in PLANT_VARIANTS' order; null where the plant cannot be engineered so. */
  output: (number | null)[];
}

/** The plants for the ship's slot, the largest first; for a ship whose slot is not known, up to the fitted one's size. */
export function plantRows(data: EngData, stats: ShipStatsData, shipType: string, modules: readonly StatModule[]): PlantRow[] {
  const fitted = modules.find((m) => m.slot === "PowerPlant");
  const sizeOf = (item: string) => Number(/_size(\d+)/.exec(item)?.[1] ?? 0);
  const most = powerPlantSize(shipType) ?? sizeOf(fitted?.item.toLowerCase() ?? "");
  const rest = modules.filter((m) => m.slot !== "PowerPlant");
  /** With what the other modules add to the plant (a Guardian distributor). */
  const gives = (item: string, blueprint: string | null, effect: string | null) =>
    plantOutput(stats, [...rest, { slot: "PowerPlant", item, modifiers: blueprint ? engineeredModifiers(stats, data, item, { blueprint, level: 5, quality: 1, effect }) : [] }]);
  const rows: PlantRow[] = [];
  for (const item of Object.keys(stats.modules)) {
    const a = moduleAttrs(stats, { slot: "PowerPlant", item });
    const size = sizeOf(item);
    if (!a?.pwrcap || size > most) continue;
    const plain = item.startsWith("int_guardian");
    const name = itemName(data, item);
    rows.push({ key: item, item, name, size, mass: a.mass ?? 0, output: PLANT_VARIANTS.map((v) => (v.blueprint && plain ? null : gives(item, v.blueprint, v.effect))) });
    const merc = MERC[item];
    if (merc && data.blueprints[merc]) rows.push({ key: `${item}|merc`, item, name: `${name}, ${data.blueprints[merc]!.name} G5`, size, mass: a.mass ?? 0, output: PLANT_VARIANTS.map((v) => (v.blueprint ? null : gives(item, merc, null))) });
  }
  return rows.sort((a, b) => b.size - a.size || Math.max(...b.output.map(Number)) - Math.max(...a.output.map(Number)));
}
