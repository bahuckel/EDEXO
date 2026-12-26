/** `GET /api/galaxy/wolf-rayets` (server/wolfRayetList.ts): predicted Wolf-Rayet stars Spansh and EDAstro do not have. */
import type { Vec3 } from "../boxelOrder.js";
import type { SystemLogged } from "./systemLogged.js";

export interface PredictedWolfRayet {
  name: string;
  address: string;
  /** How likely the number is a system and its star a Wolf-Rayet. */
  share: number;
  /** The likeliest subtype ("WO", "WC", "WN", "WNC"). */
  sub: string | null;
  /** Birth mass, 1/256 solar masses (the subtype goes by it). */
  birthMass: number;
  /** Where it is (shared/stellarPlacement.ts): exact for all but one in a thousand. */
  pos: Vec3;
  distanceLy: number;
  /** The class the game gave when he targeted it or plotted a route through it: a Wolf-Rayet, not flown to yet. */
  seen?: string;
  /** What EDSM and Spansh say of it, asked once the game has named its star. */
  logged?: SystemLogged;
}

export interface WolfRayetSector {
  sector: string;
  /** To its nearest listed system, light years. */
  distanceLy: number;
  /** Its systems with a share of the asked minimum or more, but for those EDSM or Spansh turned out to have. */
  count: number;
  /** The nearest of them, seen ones first. */
  systems: PredictedWolfRayet[];
}

/** A system predicted a Wolf-Rayet whose star the game has told him since. */
export interface WolfRayetCheck {
  name: string;
  address: string;
  /** The game's class ("WO", "O", "B" …). */
  starClass: string;
  right: boolean;
  /** What EDSM and Spansh say of it, where they were asked. */
  logged?: SystemLogged;
}

export interface WolfRayetListDTO {
  min: number;
  /** Such systems in the whole galaxy. */
  total: number;
  sectors: WolfRayetSector[];
  /** The predictions he has checked, by a target, a plotted route or a visit; the right ones first. */
  checked: WolfRayetCheck[];
}
