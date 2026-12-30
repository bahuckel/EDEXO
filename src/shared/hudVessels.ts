/**
 * What the commander can be in, for the HUD profiles (client/launcher/hudProfiles.js): each ship they own by its type,
 * the vehicles a ship carries by model, and every fighter as one. A ship by type and not by its id: the cockpit, and with
 * it what suits a HUD, is the type's, and the game gives a sold ship's id to the next one. Also the suit worn on foot,
 * and the two scanners the game shows in place of the cockpit.
 */
import type { EngineeringState } from "./engineeringState.js";
import { VEHICLE_NAMES, type ShipDamageState } from "./shipDamage.js";
import { shipTypeName } from "./shipNames.js";

export interface HudVessel {
  /** "explorer_nx", "lander01", "mev_rhino", or "fighter"; "suit" or "suit:explorationsuit"; "screen:fss". */
  key: string;
  name: string;
}

export interface HudVesselsDTO {
  /** Null on foot, in a taxi or another commander's ship, or when not known: the HUD keeps the profile it has. */
  now: HudVessel | null;
  /** On foot: the suit worn, ON_FOOT while the game has not named one. */
  suit: HudVessel | null;
  /** The scanner the game shows in place of the cockpit. */
  screen: HudVessel | null;
  ships: HudVessel[];
  vehicles: HudVessel[];
}

const FIGHTER: HudVessel = { key: "fighter", name: "Fighters" };
const VEHICLES: readonly HudVessel[] = [
  ...["lander01", "mev_rhino", "testbuggy", "combat_multicrew_srv_01"].map((key) => ({ key, name: VEHICLE_NAMES[key]! })),
  FIGHTER,
];

/** On foot in any suit. */
export const ON_FOOT: Readonly<HudVessel> = { key: "suit", name: "On foot" };
/** By type: the game's own name carries the grade too ("explorationsuit_class3"). */
export const SUITS: readonly HudVessel[] = [
  { key: "suit:explorationsuit", name: "Artemis suit" },
  { key: "suit:utilitysuit", name: "Maverick suit" },
  { key: "suit:tacticalsuit", name: "Dominator suit" },
  { key: "suit:flightsuit", name: "Flight suit" },
];
/** `focus`: Status.json's `GuiFocus` while it is up. */
export const SCREENS: readonly (HudVessel & { focus: number })[] = [
  { key: "screen:fss", name: "System scanner (FSS)", focus: 9 },
  { key: "screen:dss", name: "Surface scanner (DSS)", focus: 10 },
];
/** The scanner this `GuiFocus` stands for. */
export const screenOf = (guiFocus: number): HudVessel | null => {
  const s = SCREENS.find((x) => x.focus === guiFocus);
  return s ? { key: s.key, name: s.name } : null;
};

export interface VesselSource {
  shipDamage: Pick<ShipDamageState, "vehicles" | "inVehicle">;
  engineering: Pick<EngineeringState, "ships" | "currentShipId" | "suits" | "loadouts" | "currentLoadoutId">;
  /** Where the commander is (gameStateEventsOrganic.ts noteAboard). */
  aboard: "ship" | "srv" | "foot" | "other" | null;
  /** What the game has in front (Status.json `GuiFocus`). */
  guiFocus: number;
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

/** The game names the suit (`SuitLoadout`) right after each `Disembark`, and at a login on foot. */
function suitNow(s: VesselSource): HudVessel | null {
  if (s.aboard !== "foot") return null;
  const { suits, loadouts, currentLoadoutId } = s.engineering;
  const worn = suits[String(loadouts[String(currentLoadoutId)]?.suitId)]?.name.replace(/_class\d+$/, "");
  return SUITS.find((x) => x.key === `suit:${worn}`) ?? ON_FOOT;
}

export function hudVessels(s: VesselSource): HudVesselsDTO {
  const types = [...new Set(Object.values(s.engineering.ships).map((x) => x.type))].filter(Boolean);
  return {
    now: vesselNow(s),
    suit: suitNow(s),
    screen: screenOf(s.guiFocus),
    ships: types.map((key) => ({ key, name: shipTypeName(key) })).sort((a, b) => a.name.localeCompare(b.name)),
    vehicles: [...VEHICLES],
  };
}
