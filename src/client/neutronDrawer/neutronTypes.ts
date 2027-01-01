/**
 * The Neutron route drawer's shapes (NeutronDrawer.tsx): the ship and download status the server sends, a planned
 * route and its hops, the route being flown, and the small checks and labels the drawer's parts share.
 */
import type { StarPredictionMode } from "@shared/starPredictions";
import { fsdPercent } from "@shared/fsdWear";
import type { LiveRouteView } from "../galaxy3d/LiveRouteBanner";
import type { LiveStop, Plotted } from "../galaxy3d/NeutronHopTable";

export const isBoost = (v: unknown): v is number | null => v === null || v === 4 || v === 6;
/** The fuel reserve, in per cent of the tank (plan 1.3.4 S-7). */
export const isReservePct = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 50;
/** The least chance a predicted neutron star needs, in per cent (owner, 2026-11-29: 80 % unless changed). */
export const isMinPct = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 50 && v <= 99;

export type Pt = { x: number; y: number; z: number };
/** A stop: its place, and its address when the search gave one (its worth from Spansh, plan 1.3.3 R-3). */
export type Stop = Pt & { name: string; address?: number };

export interface Ship {
  rangeLy: number | null;
  jumpsPerTank: number | null;
  jumpsNow: number | null;
  /** The main tank the plan starts from (t): live, or the last known with its time; null unknown (a full tank). */
  fuelNowT?: number | null;
  fuelNowFrom?: "live" | "last" | null;
  fuelNowAt?: string | null;
  fsdHealth: number | null;
  wearPerBoost: number;
  wearIsDefault: boolean;
  /** This ship's own supercharges, other ships with the same drive, or the default (shared/fsdWear.ts). */
  wearFrom: "ship" | "drive" | "default";
  /** The Mk II SCO drive with no wear of its own measured yet: the Mk I SCO's figure stands in (shared/fsdWear.ts). */
  wearMk2Default?: boolean;
  /** A supercharge multiplies the range by this: the drive's (6 for the Mk II SCO drive, else 4). */
  boostFactor: number;
  /** The ship type is one the app knows; when not, the commander's own ×4 / ×6 is kept. */
  shipKnown?: boolean;
  shipType: string | null;
  fsdWarn: number;
  position: Pt | null;
  system: string | null;
}
export interface Status {
  present: boolean;
  neutrons: number | null;
  dump: string | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  release: { neutrons: number; bytes: number } | null;
  ship: Ship | null;
  /** The boxel facts table predicted neutron stars need (server/predictedNeutrons.ts). */
  facts?: { present: boolean; boxels: number | null; downloading: { done: number; total: number | null } | null; error: string | null };
  /** Options → Star predictions: "off" greys out the predicted neutron stars switch (owner 2026-12-01). */
  starPredictions?: StarPredictionMode;
}
export interface NeutronHopDTO {
  name: string;
  x: number;
  y: number;
  z: number;
  kind: "start" | "neutron" | "waypoint";
  jumps: number;
  boosted: number;
  distanceLy: number;
  refuel: boolean;
  /** Scoop to half a tank, not full: the plan counts on the lighter ship's range. */
  refuelHalf?: boolean;
  scoopOnWay: boolean;
  scoopLs: number | null;
  jumpsLeft: number;
  /** The plan's fuel there in jumps, on arrival and on leaving: sent back with "Fly this route" (plan 1.3.4 S-9). */
  fuelArrive?: number;
  fuelLeave?: number;
  fsdHealth: number | null;
  /** "Use Jumponium": the FSD injections planned for this hop's normal jumps (one jump fewer), else null. */
  inject?: { tier: "basic" | "standard" | "premium"; count: number } | null;
  /** The unboosted range the hop is planned with: the fuel aboard as it leaves sets it. */
  rangeLy?: number;
  /** The neutron star's system address: its worth from Spansh (plan 1.3.3 R-3). */
  address?: number;
  /** A predicted neutron star nobody has logged: how likely it is one, 0-1 (server/predictedNeutrons.ts). */
  chance?: number;
  /** The neutron star is not where the ship arrives: star `body`, this far on (server/secondNeutrons.ts). */
  second?: { ls: number; body: string };
  /** Known from a plotted route, not from a visit: no scan of it has been sent in (server/newerNeutrons.ts). */
  routeOnly?: boolean;
  /** Fuel in tonnes: left on arrival, spent since the hop before, and the most a normal jump spends. */
  fuelT?: { left: number; used: number; jump: number };
}
export interface RouteDTO {
  hops: NeutronHopDTO[];
  jumps: number;
  boosted: number;
  distanceLy: number;
  plainJumps: number;
  refuels: number;
  repairBefore: number | null;
  unsafeLegs: number[];
  /** Legs planned without the reserve: no way kept it (plan 1.3.4 S-7). */
  reserveDropped?: number[];
  /** Asked with predicted neutron stars: whether the facts table is there, how many the way offered, from what chance. */
  predicted?: { facts: boolean; candidates: number; minChance: number } | null;
  waypoints: Stop[];
  /** The range it was planned with, and the supercharge when one was picked (else the ship's own). */
  ship?: { rangeLy: number; boost?: number };
  ms: number;
  /** "Use Jumponium" (owner, 2026-10-13: a toggle): what the injections do on this route and what they take. */
  jumponium?: {
    on: boolean;
    /** Jumps they take off (on), or would (off), with the materials held. */
    possible: number;
    /** Hops an injection would shorten with more materials than are held. */
    short?: number;
    plan: { saved: number; used: Record<string, number>; needs: Record<string, number>; short?: number } | null;
    held: Record<string, number> | null;
    makes: { tier: string; name: string; count: number }[] | null;
    /** An AFMU is fitted: the AFM refills the hold makes; null without one. */
    afmu?: { tier: string; name: string; count: number }[] | null;
  };
}

export const TIER_NAME: Record<string, string> = { basic: "Basic", standard: "Standard", premium: "Premium" };
export const SYMBOL: Record<string, string> = {
  carbon: "C",
  vanadium: "V",
  germanium: "Ge",
  arsenic: "As",
  cadmium: "Cd",
  niobium: "Nb",
  yttrium: "Y",
  polonium: "Po",
};

/** The route being flown (`/api/neutron/live`, plan 8.5). */
export interface LiveDTO {
  active: boolean;
  view: (LiveRouteView & { done: boolean }) | null;

  hops: LiveStop[] | null;
  /** Bumped with every new route, a re-plot from where the ship went included. */
  version: number;
  /** The game's own plot to the next stop, star by star; null without one. */
  plotted?: Plotted | null;
  /** Predicted stops found to be neutron stars, and not, on the route being flown (addresses as text). */
  checked?: string[];
  notNeutron?: string[];
}

/** The FSD's health, cut off to whole per cent as the game shows it (shared/fsdWear.ts fsdPercent). */
export const pct = (v: number | null) => (v == null ? "?" : `${fsdPercent(v)} %`);

/** The verdict hooks a hop table passes to its predicted stops ("Real neutron: ✓ ✗"). */
export interface NeutronVerdict {
  state: (h: { address?: number }) => boolean | null;
  onVerdict: (h: { address?: number; name: string; chance?: number }, n: boolean) => void;
}
