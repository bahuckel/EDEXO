/** The neutron route being flown (server/neutronLive.ts, plan 8.5) and the FSD's health, for the HUD and the header. */

/** What the HUD and the header show of the route being flown. */
export interface NeutronLiveDTO {
  /** The stop reached last (0: the start) and the stops after the start. */
  at: number;
  total: number;
  /** The stop to fly to next (on the clipboard), the jumps to it and whether the first one is supercharged. */
  next: string | null;
  /**
   * The next stop is a predicted neutron star nobody has logged, not yet checked: how likely it is one, 0-1 (owner,
   * 2026-11-29: "the % of how sure EDEXO is that its a neutron star").
   */
  nextChance?: number;
  /**
   * A predicted stop the game showed not to be a neutron star (its star class from FSDTarget or StartJump; null: he
   * flagged it): the route is planned again without it. Shown until the next jump.
   */
  notNeutron?: { name: string; starClass: string | null };
  /** The game plotted more jumps to the next stop than the plan has for it (neutronJumpGuard.ts), until the next jump. */
  plotTooLong?: { name: string; game: number; planned: number };
  nextJumps: number;
  nextBoosted: boolean;
  /** The ship is in the stop reached last (not between two stops). */
  onStop: boolean;
  /** At that stop: scoop its own star first (this far), then supercharge. */
  refuelHere: boolean;
  /** Scoop to half a tank there, not full: the plan's next jumps count on the lighter ship's range. */
  refuelHalf: boolean;
  scoopLs: number | null;
  /** At a refuel stop: how much to scoop (server/neutronFuelWindow.ts); null elsewhere or when unknown. */
  refuelWindow?: RefuelWindowDTO | null;
  superchargeHere: boolean;
  /** The neutron star there is not where the ship arrives: star `body` ("B"), this far on (server/secondNeutrons.ts). */
  superchargeAt?: { ls: number; body: string };
  /** The normal jumps to the next stop need a scoopable star on the way. */
  scoopOnWay: boolean;
  /** "Use Jumponium": FSD injections planned for the normal jumps to the next stop, one per jump. */
  nextInject: { tier: "basic" | "standard" | "premium"; count: number } | null;
  /** The ship left the route: it is being planned again from here. */
  replanning: boolean;
  /** Why, when it is not the ship leaving the route: the tank differs from the plan's (plan 1.3.4 S-9). */
  replanWhy?: string;
  /**
   * The last re-plot found no fuel-safe neutron way from here (a refuel missed) and kept the route rather than hand
   * over the game's plot to the destination (a guild mate, 2026-11-08): scoop a star, and it plans again.
   */
  noFuelWay?: boolean;
  /** The last stop is reached: shown until the next jump. */
  done: boolean;
  /** The route's last stop. */
  destination: string;
  /**
   * A fleet carrier route from Spansh (plan 1.3.6): the stops follow the commander's carrier, not the ship, and the
   * next one goes to the clipboard when the carrier arrives at a stop.
   */
  carrier?: boolean;
  /** No neutron star among the stops (a Spansh exobiology, riches or plotter route): labelled "Route", not "Neutron". */
  noNeutrons?: boolean;
  /** Jumps and destinations done (shared/routeProgress.ts); absent from an older server and once the route is done. */
  progress?: RouteProgressDTO;
}

/** A star between two stops of a route: one jump. */
export interface BetweenStopDTO {
  /** Null: nobody has reported a system there that fits (its place is the one on the straight line): not listed, its jump counts with the next. */
  name: string | null;
  x: number;
  y: number;
  z: number;
  /** The jump to it (ly). */
  ly: number;
  /** Its main star's class ("K"), and whether it can be scooped; absent when unknown. */
  star?: string;
  scoop?: boolean;
}

/** `POST /api/neutron/between`: the jumps from one stop to the next (server/neutronBetween.ts). */
export interface BetweenAskDTO {
  from: { x: number; y: number; z: number };
  to: { name: string; x: number; y: number; z: number };
  /** All of them, the last one to the stop itself included; the first one supercharged. */
  jumps: number;
  boosted: boolean;
  /** The unboosted range they are planned with (ly), and what a supercharge multiplies it by. */
  rangeLy: number | null;
  boost: number;
  /** A star to scoop is needed on the way. */
  scoop: boolean;
  inject: { tier: "basic" | "standard" | "premium"; count: number } | null;
}

export interface BetweenAnswerDTO {
  stops: BetweenStopDTO[];
  /** Ask this next: the rest of a long stretch. Null: these are all. */
  more: BetweenAskDTO | null;
  /** False: EDEXO-API could not be asked for all of them. */
  asked: boolean;
}

/** How far along a route is: jumps, destinations (the commander's waypoints) and stops (every hop), done and in all. */
export interface RouteProgressDTO {
  jump: number;
  jumps: number;
  dest: number;
  dests: number;
  stop: number;
  stops: number;
}

/**
 * The fuel to scoop to at a refuel stop (t): at least `minT` to reach the next refuel, at most `maxT` for every
 * supercharge before it to reach as planned; the tank, the fuel aboard now, and the stops until the next refuel.
 */
export interface RefuelWindowDTO {
  minT: number;
  maxT: number;
  tankT: number;
  nowT: number | null;
  toStop: number;
}

/** The FSD's health now (shared/fsdWear.ts): from the last Loadout, less the supercharges since. */
export interface FsdHealthDTO {
  health: number;
  /** Under 80 %: further supercharges before a repair are not recommended. */
  warn: boolean;
  /** Supercharges since the Loadout, and whether their wear is the default rather than learned. */
  boostsSince: number;
  estimate: boolean;
}
