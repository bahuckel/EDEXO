/**
 * What the commander can be in, for the HUD profiles (client/launcher/hudProfiles.js): each ship they own by its type,
 * the vehicles a ship carries by model, and every fighter as one. A ship by type and not by its id: the cockpit, and with
 * it what suits a HUD, is the type's, and the game gives a sold ship's id to the next one.
 */
import type { EngineeringState } from "./engineeringState.js";
import { VEHICLE_NAMES, type ShipDamageState } from "./shipDamage.js";
import { shipTypeName } from "./shipNames.js";

export interface HudVessel {
  /** "explorer_nx", "lander01", "mev_rhino", or "fighter". */
  key: string;
  name: string;
}

export interface HudVesselsDTO {
  /** Null on foot, in a taxi or another commander's ship, or when not known: the HUD keeps the profile it has. */
  now: HudVessel | null;
  ships: HudVessel[];
  vehicles: HudVessel[];
}

const FIGHTER: HudVessel = { key: "fighter", name: "Fighters" };
const VEHICLES: readonly HudVessel[] = [
  ...["lander01", "mev_rhino", "testbuggy", "combat_multicrew_srv_01"].map((key) => ({ key, name: VEHICLE_NAMES[key]! })),
  FIGHTER,
];

export interface VesselSource {
  shipDamage: Pick<ShipDamageState, "vehicles" | "inVehicle">;
  engineering: Pick<EngineeringState, "ships" | "currentShipId">;
  /** Where the commander is (gameStateEventsOrganic.ts noteAboard). */
  aboard: "ship" | "srv" | "foot" | "other" | null;
}

function vesselNow(s: VesselSource): HudVessel | null {
  const { inVehicle, vehicles } = s.shipDamage;
  if (inVehicle) {
    const v = vehicles.find((x) => x.key === inVehicle);
    if (v?.kind === "fighter") return { ...FIGHTER, name: "Fighter" };
    return v?.type ? { key: v.type, name: VEHICLE_NAMES[v.type] ?? v.name } : null;
  }
  if (s.aboard !== "ship" || s.engineering.currentShipId == null) return null;
  const type = s.engineering.ships[String(s.engineering.currentShipId)]?.type;
  return type ? { key: type, name: shipTypeName(type) } : null;
}

export function hudVessels(s: VesselSource): HudVesselsDTO {
  const types = [...new Set(Object.values(s.engineering.ships).map((x) => x.type))].filter(Boolean);
  return {
    now: vesselNow(s),
    ships: types.map((key) => ({ key, name: shipTypeName(key) })).sort((a, b) => a.name.localeCompare(b.name)),
    vehicles: [...VEHICLES],
  };
}
