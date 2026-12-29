/**
 * A build's combat and flight numbers (owner 2026-12-18, build vs build: "also combat parameters and so on, shields,
 * damage per second, everything"), from each module's base values (data/engineering/shipstats.json, EDSY's data, built
 * by docs/perf/build_shipstats.py) with the engineering's own values over them (the journal's and SLEF's modifiers
 * carry the final value in the same units: KineticResistance 49.9 = kinres 49.9; 65,649 OriginalValues in the owner's
 * journals equal the base values).
 *
 * The game's rules as the community measured them: shield strength from the generator's mass curve on the hull's mass,
 * times one plus the boosters; boosters' and hull reinforcements' resistances stack with diminishing returns; speed from
 * the thrusters' mass curve on the ship's mass with a full tank. Every figure assumes every module on (a module the
 * build switched off counts as off), four pips where pips matter, nothing in the hold. Pure.
 */

import { driveRangeLy } from "./fsdDrives";

export type Attrs = Record<string, number>;

export interface ShipStatsData {
  format: number;
  /** How engineering changes each attribute (EDSY's attribute flags; engineeringMath.ts). */
  rules?: Record<string, import("./engineeringMath").AttrRule>;
  labels: Record<string, string>;
  ships: Record<string, Attrs & { name?: string }>;
  armour: Record<string, Attrs>;
  modules: Record<string, Attrs & { mtype?: string }>;
}

export interface StatModule {
  slot: string;
  item: string;
  /** false: switched off in the build (not counted for power, shields, weapons). */
  on?: boolean;
  modifiers?: readonly { label: string; value: number | null }[];
}

export interface Resist {
  kinetic: number;
  thermal: number;
  explosive: number;
  caustic?: number;
}

export interface ShipCombatStats {
  /** Hull mass plus every module (the game's UnladenMass), t. */
  unladenMass: number;
  /**
   * The jump range unladen, as the game's Loadout gives it (fuel for one jump aboard): the FSD's optimal mass over the
   * ship's mass, times (max fuel per jump / fuel multiplier) ^ (1 / fuel power), plus a Guardian booster's. 0 when the
   * data has no FSD for it.
   */
  jumpRange: number;
  /** Cargo racks' capacity and the fuel tanks' (the reserve left out), t. */
  cargoCap: number;
  fuelCap: number;
  /** A shield generator fitted and on: without one the shield numbers mean nothing. */
  hasShield: boolean;
  /** Shield strength, MJ (0: no generator, or it is off). */
  shield: number;
  shieldResist: Resist;
  /** MJ/s while up. */
  shieldRegen: number;
  /** Every shield cell bank's cells, each cell's MJ times cells (clip and spares), MJ. */
  shieldCells: number;
  armour: number;
  armourResist: Resist;
  /** Module protection from module reinforcements, 0..1 of the damage to modules they take. */
  moduleProtection: number;
  /** Every weapon firing, damage per second; by type (shares of the total). */
  dps: number;
  dpsByType: { kinetic: number; thermal: number; explosive: number; absolute: number; other: number };
  /** With reloads: damage per second over a long fight (ammo aside). */
  sustainedDps: number;
  /** WEP capacitor: how long every weapon fires before it runs dry (Infinity: never), s. */
  wepTime: number;
  /** Heat from firing every weapon, per second. */
  weaponHeat: number;
  /** Power plant output and what every module switched on draws (weapons deployed), MW. */
  powerCapacity: number;
  powerDraw: number;
  /** m/s with a full tank and an empty hold, four pips to ENG; 0 when the data has no thrusters for it. */
  topSpeed: number;
  boostSpeed: number;
  /** Armour hardness (the ship's), against which weapons' armour piercing counts. */
  hardness: number;
  weapons: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A module's values: its base ones with the engineering's own over them. */
export function moduleAttrs(data: ShipStatsData, m: StatModule): Attrs | null {
  const item = m.item.toLowerCase();
  const base = data.armour[item] ?? data.modules[item];
  if (!base) return null;
  const out: Attrs = { ...base };
  for (const x of m.modifiers ?? []) {
    const attr = data.labels[x.label];
    if (attr && finite(x.value)) out[attr] = x.value;
  }
  /*
    The engineering's strength multiplier lifts the generator's (thrusters') whole curve, its min and max multipliers
    with the optimal one: EDSY's 498.6 MJ for the owner's Krait Mk II (4A Reinforced G5, 175.5 % of 120 %) needs it;
    lifting the optimal one alone gave 545.9.
  */
  for (const [opt, lo, hi] of [
    ["genoptmul", "genminmul", "genmaxmul"],
    ["engoptmul", "engminmul", "engmaxmul"],
  ] as const) {
    const was = base[opt];
    if (finite(was) && was > 0 && finite(out[opt]) && out[opt] !== was) {
      const r = out[opt]! / was;
      if (finite(base[lo])) out[lo] = base[lo]! * r;
      if (finite(base[hi])) out[hi] = base[hi]! * r;
    }
  }
  return out;
}

/**
 * The generator's (or thrusters') mass curve: the multiplier at `mass`, from min / opt / max mass and their
 * multipliers. 1 at optimal; a lighter ship gets more, up to the max multiplier at min mass.
 */
export function massCurve(mass: number, minMass: number, optMass: number, maxMass: number, minMul: number, optMul: number, maxMul: number): number {
  if (!(maxMass > minMass) || maxMul === minMul) return optMul;
  const xnorm = Math.max(0, Math.min(1, (maxMass - mass) / (maxMass - minMass)));
  const optNorm = Math.min(1, (maxMass - optMass) / (maxMass - minMass));
  const exponent = Math.log((optMul - minMul) / (maxMul - minMul)) / Math.log(optNorm);
  const ynorm = Math.pow(xnorm, exponent);
  return minMul + ynorm * (maxMul - minMul);
}

/**
 * Resistances that stack (boosters on a generator, hull reinforcements on bulkheads): multiplied as damage taken,
 * then the stacked part's damage multiplier past 0.7 (30 % resistance) only half counts. `base` is the generator's
 * or bulkhead's own, in % (may be negative); `extra` the add-ons', in %.
 */
export function stackResist(base: number, extra: readonly number[]): number {
  let mult = 1;
  for (const r of extra) mult *= 1 - r / 100;
  if (mult < 0.7) mult = 0.7 - (0.7 - mult) / 2;
  return 1 - (1 - base / 100) * mult;
}

const isWeapon = (slot: string) => /Hardpoint\d+$/i.test(slot) && !/^TinyHardpoint/i.test(slot);

/** What the power plant gives, MW: its own output, and the few percent a Guardian distributor adds. 0 without one. */
export function plantOutput(data: ShipStatsData, modules: readonly StatModule[]): number {
  const plant = modules.find((m) => m.slot === "PowerPlant");
  const own = (plant && moduleAttrs(data, plant)?.pwrcap) || 0;
  const more = modules.reduce((s, m) => s + ((m.on !== false && moduleAttrs(data, m)?.pwrbst) || 0), 0);
  return own * (1 + more / 100);
}

export function shipCombatStats(data: ShipStatsData, shipType: string, modules: readonly StatModule[]): ShipCombatStats | null {
  const ship = data.ships[shipType.toLowerCase()];
  if (!ship) return null;
  const hullMass = ship.mass ?? 0;
  const list = modules.map((m) => ({ m, a: moduleAttrs(data, m) })).filter((x): x is { m: StatModule; a: Attrs } => !!x.a);
  const on = list.filter((x) => x.m.on !== false);
  const unladenMass = hullMass + list.reduce((s, x) => s + (x.a.mass ?? 0), 0);
  const fuel = list.reduce((s, x) => s + (x.m.slot === "FuelTank" || /fueltank/i.test(x.m.item) ? (x.a.fuelcap ?? 0) : 0), 0) + (ship.fuelreserve ?? 0);

  // Shields: the generator on the hull's mass, the boosters on top, Guardian reinforcements as flat MJ.
  const gen = on.find((x) => x.a.genoptmul != null && x.a.genminmass != null);
  const boosters = on.filter((x) => x.a.shieldbst != null);
  const g = gen?.a;
  const genMul = g ? massCurve(hullMass, g.genminmass!, g.genoptmass!, g.genmaxmass!, g.genminmul!, g.genoptmul!, g.genmaxmul!) / 100 : 0;
  const boost = boosters.reduce((s, x) => s + (x.a.shieldbst ?? 0), 0) / 100;
  const flatShield = on.filter((x) => x.a.shieldrnf != null && x.a.shieldbst == null).reduce((s, x) => s + (x.a.shieldrnf ?? 0), 0);
  const shield = g ? (ship.shields ?? 0) * genMul * (1 + boost) + flatShield : 0;
  const shieldResist: Resist = {
    kinetic: g ? stackResist(g.kinres ?? 0, boosters.map((x) => x.a.kinres ?? 0)) : 0,
    thermal: g ? stackResist(g.thmres ?? 0, boosters.map((x) => x.a.thmres ?? 0)) : 0,
    explosive: g ? stackResist(g.expres ?? 0, boosters.map((x) => x.a.expres ?? 0)) : 0,
  };
  const shieldCells = on
    .filter((x) => x.a.shieldrnfps != null && x.a.scbdur != null)
    .reduce((s, x) => s + x.a.shieldrnfps! * x.a.scbdur! * ((x.a.ammoclip ?? 0) + (x.a.ammomax ?? 0)), 0);

  // Armour: the bulkheads' boost on the hull's base armour, reinforcement packages' boost and flat armour on top.
  const bulk = list.find((x) => x.m.slot === "Armour")?.a;
  const hrps = on.filter((x) => x.m.slot !== "Armour" && (x.a.hullrnf != null || (x.a.hullbst != null && x.a.shieldbst == null)));
  const hullBoost = ((bulk?.hullbst ?? 0) + hrps.reduce((s, x) => s + (x.a.hullbst ?? 0), 0)) / 100;
  const armour = (ship.armour ?? 0) * (1 + hullBoost) + hrps.reduce((s, x) => s + (x.a.hullrnf ?? 0), 0);
  const armourResist: Resist = {
    kinetic: stackResist(bulk?.kinres ?? 0, hrps.map((x) => x.a.kinres ?? 0)),
    thermal: stackResist(bulk?.thmres ?? 0, hrps.map((x) => x.a.thmres ?? 0)),
    explosive: stackResist(bulk?.expres ?? 0, hrps.map((x) => x.a.expres ?? 0)),
    caustic: stackResist(bulk?.caures ?? 0, hrps.map((x) => x.a.caures ?? 0)),
  };
  const mrps = on.filter((x) => x.a.dmgprot != null);
  const moduleProtection = 1 - mrps.reduce((p, x) => p * (1 - (x.a.dmgprot ?? 0) / 100), 1);

  /*
    Weapons: damage per shot times projectiles times shots a second; a beam (no rate of fire) does its damage each
    second. With a clip, the reloads taken out. Each weapon's own numbers, the game's for an engineered one (EDSY's
    link import drops some weapons' blueprints: the owner's overcharged multicannons read as stock there).
  */
  const weapons = on.filter((x) => isWeapon(x.m.slot) && x.a.damage != null);
  const dpsByType = { kinetic: 0, thermal: 0, explosive: 0, absolute: 0, other: 0 };
  let dps = 0;
  let sustainedDps = 0;
  let wepDraw = 0;
  let weaponHeat = 0;
  for (const { a } of weapons) {
    const rof = a.rof ?? 1;
    const d = a.rof != null ? a.damage! * (a.rounds ?? 1) * rof : a.damage!;
    dps += d;
    const clipTime = a.ammoclip && a.rldtime ? a.ammoclip / rof : 0;
    sustainedDps += clipTime ? (d * clipTime) / (clipTime + a.rldtime!) : d;
    const w = { kinetic: a.kinwgt ?? 0, thermal: a.thmwgt ?? 0, explosive: a.expwgt ?? 0, absolute: a.abswgt ?? 0 };
    const sum = w.kinetic + w.thermal + w.explosive + w.absolute;
    if (sum > 0) for (const k of ["kinetic", "thermal", "explosive", "absolute"] as const) dpsByType[k] += (d * w[k]) / sum;
    else dpsByType.other += d;
    wepDraw += (a.distdraw ?? 0) * rof;
    weaponHeat += (a.thmload ?? 0) * rof;
  }
  const dist = list.find((x) => x.m.slot === "PowerDistributor")?.a;
  const net = wepDraw - (dist?.wepchg ?? 0);
  const wepTime = !weapons.length || net <= 0 ? Infinity : (dist?.wepcap ?? 0) / net;

  const powerDraw = on.reduce((s, x) => s + (x.a.pwrdraw ?? 0), 0);

  const fsd = list.find((x) => x.m.slot === "FrameShiftDrive")?.a;
  const boostLy = on.reduce((s, x) => s + (x.a.jumpbst ?? 0), 0);
  // The jump law the app's route tools use (fsdDrives.ts), at full fuel for one jump: the drive's reach plus the booster's.
  const jumpRange =
    fsd && fsd.fsdoptmass && fsd.maxfuel && fsd.fuelmul && fsd.fuelpower
      ? driveRangeLy({ optMassT: fsd.fsdoptmass, maxFuelT: fsd.maxfuel, mul: fsd.fuelmul, pow: fsd.fuelpower, boosterLy: boostLy }, fsd.maxfuel, unladenMass + fsd.maxfuel)
      : 0;

  const eng = list.find((x) => x.m.slot === "MainEngines")?.a;
  const mass = unladenMass + fuel;
  const engMul = eng && eng.engoptmul != null ? massCurve(mass, eng.engminmass!, eng.engoptmass!, eng.engmaxmass!, eng.engminmul!, eng.engoptmul!, eng.engmaxmul!) / 100 : 0;

  return {
    unladenMass,
    jumpRange,
    cargoCap: list.reduce((s, x) => s + (x.a.cargocap ?? 0), 0),
    fuelCap: fuel - (ship.fuelreserve ?? 0),
    hasShield: !!g,
    shield,
    shieldResist,
    shieldRegen: g?.genrate ?? 0,
    shieldCells,
    armour,
    armourResist,
    moduleProtection,
    dps,
    dpsByType,
    sustainedDps,
    wepTime,
    weaponHeat,
    powerCapacity: plantOutput(data, modules),
    powerDraw,
    topSpeed: (ship.topspd ?? 0) * engMul,
    boostSpeed: (ship.bstspd ?? 0) * engMul,
    hardness: ship.hardness ?? 0,
    weapons: weapons.length,
  };
}
