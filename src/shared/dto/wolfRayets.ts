/** `GET /api/galaxy/wolf-rayets` (server/wolfRayetList.ts): predicted Wolf-Rayet stars nobody has logged. */
import type { Vec3 } from "../boxelOrder.js";

export interface PredictedWolfRayet {
  name: string;
  address: string;
  /** How likely the number is a system and its star a Wolf-Rayet. */
  share: number;
  /** The likeliest subtype ("WO", "WC", "WN", "WNC"). */
  sub: string | null;
  /** Birth mass, 1/256 solar masses (the subtype goes by it). */
  birthMass: number;
  /** The sector's centre: the system is up to `withinLy` from it. */
  centre: Vec3;
  /** The class the game gave when he targeted it or plotted a route through it: a Wolf-Rayet, not flown to yet. */
  seen?: string;
}

export interface WolfRayetSector {
  sector: string;
  /** To the sector's centre, light years. */
  distanceLy: number;
  centre: Vec3;
  /** Its systems with a share of the asked minimum or more. */
  count: number;
  /** How many of them should be Wolf-Rayets: their shares added up. */
  expected: number;
  /** The likeliest of them, seen ones first, then by share and number. */
  systems: PredictedWolfRayet[];
}

/** A system predicted a Wolf-Rayet whose star the game has told him since. */
export interface WolfRayetCheck {
  name: string;
  /** The game's class ("WO", "O", "B" …). */
  starClass: string;
  right: boolean;
}

export interface WolfRayetListDTO {
  min: number;
  withinLy: number;
  /** Such systems in the whole galaxy. */
  total: number;
  sectors: WolfRayetSector[];
  /** The predictions he has checked, by a target, a plotted route or a visit; the right ones first. */
  checked: WolfRayetCheck[];
}
