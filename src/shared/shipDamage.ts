/**
 * The ship's damage, part by part (discuss item 32, owner 2026-10-22: "a top-down 2D ship view with per-part damage %").
 *
 * What the journal gives: `Loadout` lists every module with its `Health` (0..1) and the hull's `HullHealth`, but only
 * at a game load, after outfitting and after a repair; during a fight there is `HullDamage` (the hull's health when it
 * crosses a threshold) and `AfmuRepairs` (a module's health after the AFMU), nothing per module per hit. So the hull
 * is live, a module is as of the last Loadout (or AFMU), and the view says so. `Repair` / `RepairAll` set what they
 * name back to whole; `RepairDrone` (a repair limpet) says how many points of the hull came back; a ship swap or a death clears it until the next Loadout. `RebootRepair` names the slots it brought
 * back from nothing, not at what health, and takes that health from other modules.
 *
 * The vehicles the ship carries: an SRV (`LaunchSRV` / `DockSRV` / `SRVDestroyed`, `SRVType` testbuggy = Scarab,
 * combat_multicrew_srv_01 = Scorpion, mev_rhino = Rhino), a fighter (`LaunchFighter` / `DockFighter` /
 * `FighterDestroyed` / `FighterRebuilt`; its model comes from `RestockVehicle`) and the Nomad: `LaunchVessel`
 * (`VesselType` lander01) and `DockSRV`, stepping out and in with `SRV: true` as with an SRV; in older journals
 * `LaunchFighter`, with "lander01" in a field with no name. Their hull is a `HullDamage` too: `Fighter: true` for a
 * fighter or the Nomad, and no `Fighter` field at all while the commander drives an SRV. Like the hull, a vehicle's
 * figure is as of its last hit. The bay mends an SRV or a Nomad without a line in the journal: one docked at 78 % and
 * launched again had its next hit at 68 %, a line the game writes only when a hull falls under 80 %. Of a fighter no
 * such case is known, so in its bay nothing is said of it.
 *
 * What stands in the hangar the game never says. A vehicle is known from its first launch in the ship (by the game's id
 * for it, which it keeps) or from its purchase, and then remembered with the ship. The hangars in `Loadout` say how many
 * there can be.
 */

export type ShipPartGroup = "core" | "hardpoint" | "utility" | "optional";

export interface ShipPart {
  slot: string;
  item: string;
  label: string;
  group: ShipPartGroup;
  /** 0..1, or null when the journal did not say. */
  health: number | null;
  /** Was out, and a reboot brought it back at a health the journal does not say (then null above). */
  rebooted?: true;
}

export type VehicleKind = "srv" | "fighter" | "slv";

export interface ShipVehicle {
  /** One per kind and model: "srv:testbuggy", "fighter:independent_fighter", "slv:lander01". */
  key: string;
  kind: VehicleKind;
  /** The journal's name for the model, or null when it did not say. */
  type: string | null;
  name: string;
  state: "out" | "docked" | "destroyed";
  /** 0..1 as of its last HullDamage, or null when nothing was said yet. */
  hull: number | null;
  hullAt: string | null;
  /** Who flies or drives it when it is out. */
  pilot: "you" | "crew" | null;
  /** The game's id of the one launched last, which `Embark`, `Disembark` and `DockSRV` name. */
  id?: number;
}

/** What another of the commander's ships carries; `ship`: its type, since the game gives a sold ship's id to the next one. */
export interface ShipHangar {
  ship: string | null;
  vehicles: ShipVehicle[];
}

export interface ShipDamageState {
  ship: string | null;
  /** The game's id of the ship flown, as of its Loadout. */
  shipId: number | null;
  shipName: string | null;
  shipIdent: string | null;
  /** 0..1, or null before a Loadout. */
  hull: number | null;
  /** When the hull figure was last told (a Loadout or a HullDamage). */
  hullAt: string | null;
  parts: ShipPart[];
  /** The Loadout the module figures come from. */
  loadoutAt: string | null;
  /** The ship's vehicles, newest launch or purchase first (`shipDamageCarried`: those it has the bays for). */
  vehicles: ShipVehicle[];
  /** The other ships', by ShipID. Kept here, not sent to the pages. */
  hangars?: Record<string, ShipHangar>;
  /** The vehicle the commander is in (its key), or null in the ship itself (or on foot). */
  inVehicle: string | null;
  /** The fighter model the hangar was last restocked with (`RestockVehicle`), for a LaunchFighter that does not say. */
  fighterType: string | null;
}

export function newShipDamage(): ShipDamageState {
  return {
    ship: null,
    shipId: null,
    shipName: null,
    shipIdent: null,
    hull: null,
    hullAt: null,
    parts: [],
    loadoutAt: null,
    vehicles: [],
    hangars: {},
    inVehicle: null,
    fighterType: null,
  };
}

/** The game's vehicle names, for when an event has no `_Localised` (old journals, a cache). */
export const VEHICLE_NAMES: Record<string, string> = {
  testbuggy: "SRV Scarab",
  combat_multicrew_srv_01: "SRV Scorpion",
  mev_rhino: "Rhino",
  lander01: "Nomad",
  independent_fighter: "Taipan",
  empire_fighter: "GU-97",
  federation_fighter: "F63 Condor",
  gdn_hybrid_fighter_v1: "XG7 Trident",
  gdn_hybrid_fighter_v2: "XG8 Javelin",
  gdn_hybrid_fighter_v3: "XG9 Lance",
};

const CORE: Record<string, string> = {
  Armour: "Armour",
  PowerPlant: "Power plant",
  MainEngines: "Thrusters",
  FrameShiftDrive: "FSD",
  LifeSupport: "Life support",
  PowerDistributor: "Power distributor",
  Radar: "Sensors",
  FuelTank: "Fuel tank",
};

/** What a module is, from its item name (`int_powerplant_size6_class5`, `hpt_pulselaser_fixed_medium`). */
const ITEM_LABELS: [RegExp, string][] = [
  [/^int_shieldgenerator/, "Shield generator"],
  [/^int_fuelscoop/, "Fuel scoop"],
  [/^int_repairer/, "AFMU"],
  [/^int_detailedsurfacescanner/, "Surface scanner"],
  [/^int_dockingcomputer/, "Docking computer"],
  [/^int_supercruiseassist/, "Supercruise assist"],
  [/^int_buggybay/, "SRV hangar"],
  [/^int_(mkii)?largebuggybay/, "Large SRV hangar"],
  [/^int_fighterbaymk2/, "Vessel hangar"],
  [/^int_fighterbay/, "Fighter hangar"],
  [/^int_fsdinterdictor/, "FSD interdictor"],
  [/^int_guardianfsdbooster/, "FSD booster"],
  [/^int_hullreinforcement/, "Hull reinforcement"],
  [/^int_modulereinforcement/, "Module reinforcement"],
  [/^int_guardianhullreinforcement/, "Guardian hull reinforcement"],
  [/^int_guardianmodulereinforcement/, "Guardian module reinforcement"],
  [/^int_guardianshieldreinforcement/, "Guardian shield reinforcement"],
  [/^int_metaalloyhullreinforcement/, "Meta-alloy reinforcement"],
  [/^int_expmodulestabiliser/, "Weapon stabiliser"],
  [/^int_cargorack/, "Cargo rack"],
  [/^int_largecargorack/, "Mk II cargo rack"],
  [/^int_corrosionproofcargorack/, "Anti-corrosion rack"],
  [/^int_(mkii_)?passengercabin/, "Cabin"],
  [/^int_silentrunning_mkii/, "Emissions sink stabiliser"],
  [/^int_fueltank/, "Fuel tank"],
  [/^int_dronecontrol_repair/, "Repair limpets"],
  [/^int_dronecontrol_collection/, "Collector limpets"],
  [/^int_dronecontrol_prospector/, "Prospector limpets"],
  [/^int_dronecontrol/, "Limpet controller"],
  [/^int_multidronecontrol/, "Multi-limpet controller"],
  [/^int_refinery/, "Refinery"],
  [/^int_shieldcellbank/, "Shield cells"],
  [/^hpt_shieldbooster/, "Shield booster"],
  [/^hpt_heatsinklauncher/, "Heat sink"],
  [/^hpt_chafflauncher/, "Chaff"],
  [/^hpt_plasmapointdefence/, "Point defence"],
  [/^hpt_electroniccountermeasure/, "ECM"],
  [/^hpt_cloudscanner/, "Wake scanner"],
  [/^hpt_cargoscanner/, "Manifest scanner"],
  [/^hpt_crimescanner/, "Warrant scanner"],
  [/^hpt_mrascanner/, "Pulse wave scanner"],
  [/^hpt_xenoscanner/, "Xeno scanner"],
  [/^hpt_pulselaserburst/, "Burst laser"],
  [/^hpt_pulselaser/, "Pulse laser"],
  [/^hpt_beamlaser/, "Beam laser"],
  [/^hpt_multicannon/, "Multi-cannon"],
  [/^hpt_cannon/, "Cannon"],
  [/^hpt_slugshot/, "Fragment cannon"],
  [/^hpt_railgun/, "Rail gun"],
  [/^hpt_plasmaaccelerator/, "Plasma accelerator"],
  [/^hpt_dumbfiremissilerack|^hpt_basicmissilerack|^hpt_missile/, "Missiles"],
  [/^hpt_minelauncher/, "Mine launcher"],
  [/^hpt_fsddestabiliserminelauncher/, "FSD mine launcher"],
  [/^hpt_advancedtorppylon/, "Torpedoes"],
  [/^hpt_drunkmissilerack/, "Pack-hounds"],
  [/^hpt_causticmissile/, "Enzyme missiles"],
  [/^hpt_human_extraction/, "Extraction missiles"],
  [/^hpt_flakmortar/, "Flak launcher"],
  [/^hpt_flechettelauncher/, "Flechette launcher"],
  [/^hpt_plasmashockcannon/, "Shock cannon"],
  [/^hpt_mkiiplasmashockautocannon/, "Mk II shock cannon"],
  [/^hpt_miningtoolv2/, "Mining volley repeater"],
  [/^hpt_causticsinklauncher/, "Caustic sink"],
  [/^hpt_antiunknownshutdown/, "Shutdown neutraliser"],
  [/^hpt_scanjammer/, "Scanner scrambler"],
  [/^hpt_manifestscanneutraliser/, "Manifest neutraliser"],
  [/^hpt_mining_seismchrgwarhd|^hpt_mining_subsurfdispmisle/, "Mining launcher"],
  [/^hpt_mininglaser/, "Mining laser"],
  [/^hpt_mining_abrblstr/, "Abrasion blaster"],
  [/^hpt_guardian/, "Guardian weapon"],
  [/^hpt_atdumbfiremissile|^hpt_atmulticannon|^hpt_atventdisruptorpylon/, "AX weapon"],
];

/** "int_powerplant_size6_class5" -> 6A; null when the item names no size and class. */
function rating(item: string): string | null {
  const m = /size(\d+)_class(\d+)/.exec(item);
  if (!m) return null;
  const cls = "EDCBA"[Number(m[2]) - 1];
  return cls ? `${m[1]}${cls}` : null;
}

function humanize(item: string): string {
  const words = item.replace(/^(int|hpt)_/, "").split("_")[0] ?? item;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Which slots carry a part worth a place on the view: core, weapons, utilities, optional internals. */
export function partOf(slot: string, item: string): Pick<ShipPart, "group" | "label"> | null {
  const it = item.toLowerCase().replace(/^\$|_name;$/g, "");
  if (slot in CORE) {
    const r = rating(it);
    return { group: "core", label: `${CORE[slot]}${r ? ` ${r}` : ""}` };
  }
  const named = ITEM_LABELS.find(([re]) => re.test(it))?.[1] ?? humanize(it);
  if (/^TinyHardpoint\d+$/i.test(slot)) return { group: "utility", label: named };
  if (/Hardpoint\d+$/i.test(slot)) {
    const size = /^(Huge|Large|Medium|Small)/i.exec(slot)?.[1];
    return { group: "hardpoint", label: `${named}${size ? ` (${size[0]!.toUpperCase()})` : ""}` };
  }
  // The slots kept for one use too (shared/shipSlots.ts): cargo, cabins, limpets, vehicles.
  if (/^(Slot\d+_Size|Military|Cargo|Passenger|LimpetController|FighterBay)\d+$/i.test(slot)) {
    const r = rating(it);
    return { group: "optional", label: `${named}${r ? ` ${r}` : ""}` };
  }
  return null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** How many vehicles a hangar holds, by its size. */
const BAYS: { item: RegExp; kinds: VehicleKind[]; bySize: Record<string, number> }[] = [
  { item: /buggybay_size(\d+)/, kinds: ["srv"], bySize: { 2: 1, 4: 2, 6: 4 } },
  { item: /fighterbay(?:mk2)?_size(\d+)/, kinds: ["fighter", "slv"], bySize: { 5: 1, 6: 2, 7: 2 } },
];

/** The ship's bays for this kind of vehicle; null where that is not known: no Loadout read yet, or a hangar of a new size. */
export function vehicleBays(s: ShipDamageState, kind: VehicleKind): number | null {
  if (!s.parts.length) return null;
  const bay = BAYS.find((b) => b.kinds.includes(kind))!;
  let bays: number | null = 0;
  for (const p of s.parts) {
    const size = bay.item.exec(p.item)?.[1];
    if (size && bays != null) bays = bay.bySize[size] == null ? null : bays + bay.bySize[size]!;
  }
  return bays;
}

/** The ship's vehicles as far as it has bays for them: a newer one took the place of an older, or of a lost one. */
export function shipDamageCarried(s: ShipDamageState): ShipVehicle[] {
  const all = s.vehicles ?? [];
  const rank = (v: ShipVehicle) => (v.state === "out" ? 0 : v.state === "docked" ? 1 : 2);
  const kept = new Set<ShipVehicle>();
  for (const { kinds } of BAYS) {
    const bays = vehicleBays(s, kinds[0]!);
    const its = all.filter((v) => kinds.includes(v.kind)).sort((a, b) => rank(a) - rank(b));
    its.forEach((v, i) => (bays == null || i < bays || v.state === "out") && kept.add(v));
  }
  return all.filter((v) => kept.has(v));
}

/** The hangars with the flown ship's own put away: what it carries stands in there, a lost one is gone. */
function stowed(s: ShipDamageState): Record<string, ShipHangar> {
  const hangars = { ...s.hangars };
  if (s.shipId == null) return hangars;
  delete hangars[s.shipId];
  const vehicles = shipDamageCarried(s)
    .filter((v) => v.state !== "destroyed" && v.type)
    .map((v) => ({ ...v, state: "docked" as const, pilot: null }));
  if (vehicles.length) hangars[s.shipId] = { ship: s.ship, vehicles };
  return hangars;
}

/** In this ship now: with what was in its hangar when they left it. */
function board(s: ShipDamageState, id: number | null, ship: string | null): void {
  if (id == null || id === s.shipId) return;
  const hangars = stowed(s);
  const its = hangars[id];
  delete hangars[id];
  const here = s.shipId == null ? s.vehicles : []; // launched before the first Loadout
  const there = its && its.ship?.toLowerCase() === ship?.toLowerCase() ? its.vehicles : [];
  s.vehicles = [...here, ...there.filter((v) => !here.some((h) => h.key === v.key))];
  if (s.shipId != null) s.inVehicle = null;
  s.hangars = hangars;
  s.shipId = id;
}

/** `ShipyardSell` and the like: the sold ship's hangar goes with it. */
export function shipDamageSold(s: ShipDamageState, j: Record<string, unknown>): void {
  const id = num(j.SellShipID ?? j.SellShipId);
  if (id == null) return;
  if (s.hangars) delete s.hangars[id];
  if (s.shipId === id) s.shipId = null;
}

export function shipDamageLoadout(s: ShipDamageState, j: Record<string, unknown>): void {
  board(s, num(j.ShipID), str(j.Ship));
  s.ship = str(j.Ship);
  s.shipName = str(j.ShipName);
  s.shipIdent = str(j.ShipIdent);
  s.hull = num(j.HullHealth);
  s.hullAt = str(j.timestamp);
  s.loadoutAt = str(j.timestamp);
  const parts: ShipPart[] = [];
  for (const raw of Array.isArray(j.Modules) ? j.Modules : []) {
    if (!raw || typeof raw !== "object") continue;
    const m = raw as Record<string, unknown>;
    const slot = str(m.Slot);
    const item = str(m.Item);
    if (!slot || !item) continue;
    const p = partOf(slot, item);
    if (!p) continue;
    parts.push({ slot, item: item.toLowerCase(), ...p, health: num(m.Health) });
  }
  s.parts = parts;
  s.vehicles = shipDamageCarried(s);
}

/**
 * `HullDamage`, to whichever hull it is about: `Fighter: true` is a fighter or the Nomad (the one the commander is in,
 * else the one his crew flies); `Fighter: false` is the ship, whoever flies it; no `Fighter` field is the vehicle the
 * commander is in (an SRV writes it so), else the ship.
 */
export function shipDamageHull(s: ShipDamageState, j: Record<string, unknown>): void {
  const h = num(j.Health);
  if (h == null) return;
  const at = str(j.timestamp);
  const pilot = j.PlayerPilot === false ? "crew" : "you";
  if (j.Fighter === true) {
    const out = s.vehicles.filter((v) => v.state === "out" && v.kind !== "srv");
    const v =
      out.find((v) => pilot === "you" && v.key === s.inVehicle) ?? out.find((v) => v.pilot === pilot) ?? out[0] ?? null;
    if (v) Object.assign(v, { hull: h, hullAt: at, pilot });
    return;
  }
  if (j.Fighter === undefined && s.inVehicle) {
    const v = s.vehicles.find((v) => v.key === s.inVehicle);
    if (v) {
      Object.assign(v, { hull: h, hullAt: at });
      return;
    }
  }
  if (j.Fighter === undefined && j.PlayerPilot === false) return;
  s.hull = h;
  s.hullAt = at;
}

/** The most vehicles remembered of one ship. */
const MOST_VEHICLES = 8;

/** One more vehicle of this model in the ship, first in the list. */
function another(s: ShipDamageState, kind: VehicleKind, type: string | null, localised: string | null): ShipVehicle {
  const model = `${kind}:${type ?? "?"}`;
  let key = model;
  for (let n = 2; s.vehicles.some((x) => x.key === key); n++) key = `${model}#${n}`;
  const fallback = kind === "srv" ? "SRV" : kind === "slv" ? "Ship-launched vessel" : "Fighter";
  const name = localised ?? (type ? VEHICLE_NAMES[type] : undefined) ?? fallback;
  const v: ShipVehicle = { key, kind, type, name, state: "docked", hull: null, hullAt: null, pilot: null };
  s.vehicles = [v, ...s.vehicles].slice(0, MOST_VEHICLES);
  return v;
}

/**
 * The vehicle a line is about: by its id, else one of its model whose id was never told, else the one lost (this is then
 * its replacement), else one not seen before. Without an id: the one of its model.
 */
function vehicleOf(s: ShipDamageState, kind: VehicleKind, type: string | null, localised: string | null, id: number | null = null): ShipVehicle {
  const same = s.vehicles.filter((x) => x.kind === kind && x.type === type);
  const v = byId(same, id) ?? same.find((x) => id == null || x.id == null) ?? same.find((x) => x.state === "destroyed");
  if (!v) return another(s, kind, type, localised);
  if (localised) v.name = localised;
  return v;
}

/** A fighter-bay launch's vessel: the unnamed field of the Rhino update ("lander01"), a named one, else the restock. */
function bayVessel(
  s: ShipDamageState,
  j: Record<string, unknown>,
): { kind: VehicleKind; type: string | null; localised: string | null } {
  const type = str(j.FighterType) ?? str(j.VesselType) ?? str(j[""]) ?? s.fighterType;
  const localised = str(j.FighterType_Localised) ?? str(j.VesselType_Localised) ?? str(j._Localised);
  const slv = /^lander/i.test(type ?? "") || /nomad/i.test(localised ?? "");
  return { kind: slv ? "slv" : "fighter", type: type ? type.toLowerCase() : null, localised };
}

/** The SRVs' names in `LaunchSRV` and, when one logs in inside one, in `LoadGame`. */
const SRV_TYPE = /^testbuggy$|^combat_multicrew_srv|^mev_/;
const NOMAD_TYPE = /^lander/;
/** What `Embark` and `Disembark` call an SRV, and `DockSRV` brings back: the Nomad too. */
const DRIVEN: VehicleKind[] = ["srv", "slv"];

/** The commander drives a Rhino: its cockpit shows the HUD's panels smaller than a ship's (electron/hudCockpit.cjs). */
export const inRhino = (s: ShipDamageState): boolean => s.vehicles.some((v) => v.key === s.inVehicle && v.type === "mev_rhino");

const findOut = (s: ShipDamageState, kinds: VehicleKind[]) =>
  s.vehicles.find((v) => v.state === "out" && kinds.includes(v.kind)) ?? null;

const byId = (vehicles: ShipVehicle[], id: number | null) => (id == null ? undefined : vehicles.find((v) => v.id === id));

/** Puts a vehicle first, out, with who drives it; the commander in it when he does. */
function launch(s: ShipDamageState, v: ShipVehicle, pilot: "you" | "crew", id: number | null = null): void {
  s.vehicles = [v, ...s.vehicles.filter((x) => x !== v)];
  // After a loss this is another one of its model: the lost one's hull is not its own.
  if (v.state === "destroyed") Object.assign(v, { hull: null, hullAt: null });
  Object.assign(v, { state: "out", pilot });
  if (id != null) v.id = id;
  if (pilot === "you") s.inVehicle = v.key;
}

/** Back in the hangar, which makes an SRV or a Nomad whole, or lost (a lost one's hull is nothing). */
function recover(s: ShipDamageState, v: ShipVehicle | null, lost: boolean, at: string | null): void {
  if (!v) return;
  v.state = lost ? "destroyed" : "docked";
  const hull = lost ? 0 : v.kind === "fighter" ? null : 1;
  Object.assign(v, { hull, hullAt: hull == null ? null : at });
  v.pilot = null;
  if (s.inVehicle === v.key) s.inVehicle = null;
}

/** A new one in the bay for the one that was lost, whole. */
function replaced(lost: ShipVehicle | undefined, at: string | null): void {
  if (lost) Object.assign(lost, { state: "docked", hull: 1, hullAt: at, pilot: null });
}

/** `RestockVehicle`: bought for a lost one, or one more. Of fighters only the model is known. */
function bought(s: ShipDamageState, j: Record<string, unknown>, at: string | null): void {
  const type = str(j.Type)?.toLowerCase();
  if (!type) return;
  const kind: VehicleKind = /buggy|srv|rhino/.test(type) ? "srv" : NOMAD_TYPE.test(type) ? "slv" : "fighter";
  if (kind !== "srv") s.fighterType = type;
  const count = kind === "fighter" ? 1 : Math.min(MOST_VEHICLES, Math.max(1, num(j.Count) ?? 1));
  for (let i = 0; i < count; i++) {
    const same = s.vehicles.filter((x) => x.type === type);
    const id = i === 0 ? num(j.ID) : null;
    const v =
      byId(same, id) ??
      same.find((x) => x.state === "destroyed") ??
      (kind === "fighter" ? same[0] : undefined) ??
      another(s, kind, type, str(j.Type_Localised));
    if (v.state === "out") continue;
    replaced(v, at);
    // Without one the next launch tells it: the new one can have the lost one's or another.
    if (id != null) v.id = id;
    else delete v.id;
  }
}

/** The vehicle events: launches, docks, losses, rebuilds, the commander switching between ship and fighter. */
export function shipDamageVehicle(s: ShipDamageState, j: Record<string, unknown>): void {
  const ev = j.event;
  const at = str(j.timestamp);
  if (ev === "LaunchSRV") {
    const type = str(j.SRVType)?.toLowerCase() ?? null;
    launch(s, vehicleOf(s, "srv", type, str(j.SRVType_Localised), num(j.ID)), j.PlayerControlled === false ? "crew" : "you", num(j.ID));
  } else if (ev === "LaunchVessel") {
    const type = str(j.VesselType)?.toLowerCase() ?? null;
    launch(s, vehicleOf(s, "slv", type, str(j.VesselType_Localised), num(j.ID)), j.PlayerControlled === false ? "crew" : "you", num(j.ID));
  } else if (ev === "DockSRV" || ev === "SRVDestroyed") {
    const type = str(j.SRVType)?.toLowerCase() ?? null;
    const id = num(j.ID);
    const name = str(j.SRVType_Localised);
    const driven = s.vehicles.filter((x) => DRIVEN.includes(x.kind));
    const out = driven.filter((x) => x.state === "out");
    // None out: it stood outside since before this login.
    const v =
      byId(driven, id) ??
      out.find((x) => type == null || x.type === type) ??
      out[0] ??
      (type ? vehicleOf(s, NOMAD_TYPE.test(type) ? "slv" : "srv", type, name, id) : null);
    if (v && !v.type && type) Object.assign(v, { type, name: name ?? VEHICLE_NAMES[type] ?? v.name, kind: NOMAD_TYPE.test(type) ? "slv" : "srv" });
    if (v && v.id == null && id != null) v.id = id;
    recover(s, v, ev === "SRVDestroyed", at);
  } else if (ev === "LaunchFighter") {
    const b = bayVessel(s, j);
    launch(s, vehicleOf(s, b.kind, b.type, b.localised), j.PlayerControlled === true ? "you" : "crew");
  } else if (ev === "DockFighter" || ev === "FighterDestroyed") {
    const mine = s.inVehicle ? s.vehicles.find((x) => x.key === s.inVehicle && x.kind !== "srv") : undefined;
    recover(s, mine ?? findOut(s, ["fighter", "slv"]), ev === "FighterDestroyed", at);
  } else if (ev === "FighterRebuilt") {
    replaced(s.vehicles.find((x) => x.kind !== "srv" && x.state === "destroyed"), at);
  } else if (ev === "VehicleSwitch") {
    // `To`: "Fighter" or "Mothership" - the commander takes the fighter over, or hands it to his crew.
    const v = findOut(s, ["fighter", "slv"]);
    if (j.To === "Fighter" && v) {
      v.pilot = "you";
      s.inVehicle = v.key;
    } else if (j.To === "Mothership") {
      if (v) v.pilot = "crew";
      s.inVehicle = null;
    }
  } else if (ev === "RestockVehicle") {
    bought(s, j, at);
  } else if (ev === "LoadGame") {
    // Logged in at an SRV's wheel: `Ship` names the SRV ("TestBuggy"), and no LaunchSRV follows. On foot it names the suit.
    const wheel = str(j.Ship)?.toLowerCase() ?? "";
    const inShip = wheel !== "" && !SRV_TYPE.test(wheel) && !NOMAD_TYPE.test(wheel) && !/suit/.test(wheel);
    // A new session: whatever was out when the game closed is back in the hangar. At the wheel or on foot it is where it was.
    for (const v of s.vehicles) {
      if (v.state !== "out") continue;
      if (inShip) recover(s, v, false, at);
      else Object.assign(v, { state: "docked", pilot: null });
    }
    s.inVehicle = null;
    // Its `ShipID` is then the vehicle's own id.
    if (SRV_TYPE.test(wheel)) launch(s, vehicleOf(s, "srv", wheel, str(j.Ship_Localised), num(j.ShipID)), "you", num(j.ShipID));
    else if (NOMAD_TYPE.test(wheel)) launch(s, vehicleOf(s, "slv", wheel, str(j.Ship_Localised), num(j.ShipID)), "you", num(j.ShipID));
  } else if (ev === "Embark" && j.SRV === true) {
    // By its id (an SRV and a Nomad can both stand outside). Else the one out, or (it stood there since before this
    // login) the one driven last, but never one whose own id says it is another: then a vehicle of no known model.
    const id = num(j.ID);
    const stood = s.vehicles.filter((x) => DRIVEN.includes(x.kind) && x.state !== "destroyed");
    const maybe = id == null ? stood : stood.filter((x) => x.id == null);
    const v = byId(stood, id) ?? maybe.find((x) => x.state === "out") ?? maybe[0] ?? (id == null ? null : vehicleOf(s, "srv", null, null));
    if (v) {
      Object.assign(v, { state: "out", pilot: "you" }, id == null ? {} : { id });
      s.inVehicle = v.key;
    }
  } else if ((ev === "Embark" || ev === "Disembark") && s.inVehicle) {
    // Back in the ship, or out on foot: no vehicle of his is taking his hits.
    s.inVehicle = null;
  }
}

/** `AfmuRepairs`: one module's health after the AFMU worked on it. */
export function shipDamageAfmu(s: ShipDamageState, j: Record<string, unknown>): void {
  const item = (str(j.Module) ?? "").toLowerCase().replace(/^\$|_name;$/g, "");
  const h = num(j.Health);
  if (!item || h == null) return;
  for (const p of s.parts) if (p.item === item) healthOf(p, h);
}

/** A part's health is known (again). */
function healthOf(p: ShipPart, h: number): void {
  p.health = h;
  delete p.rebooted;
}

/** `RebootRepair`: the modules it names (by slot) were out and work again, how well it does not say. */
export function shipDamageReboot(s: ShipDamageState, j: Record<string, unknown>): void {
  const slots = new Set((Array.isArray(j.Modules) ? j.Modules : []).map((x) => (str(x) ?? "").toLowerCase()));
  for (const p of s.parts) if (slots.has(p.slot.toLowerCase())) Object.assign(p, { health: null, rebooted: true });
}

/**
 * `RepairDrone`: what a repair limpet mended of the hull, in points of the ship's `armour`. With that not known (null) the
 * hull is not known any more either.
 */
export function shipDamageLimpet(s: ShipDamageState, j: Record<string, unknown>, armour: number | null): void {
  const points = num(j.HullRepaired);
  if (points == null || points <= 0 || s.hull == null || s.hull >= 1) return;
  s.hull = armour ? Math.min(1, s.hull + points / armour) : null;
}

/** `Synthesis` "Repair Basic" and the like: the SRV the commander is in was mended, how far the journal does not say. */
export function shipDamageSynthesis(s: ShipDamageState, j: Record<string, unknown>): void {
  if (!/^Repair\b/i.test(str(j.Name) ?? "")) return;
  const v = s.vehicles.find((x) => x.key === s.inVehicle && x.kind === "srv");
  if (v) v.hull = null;
}

/** `Repair` (names what it repaired) and `RepairAll` (everything): those parts whole again. */
export function shipDamageRepair(s: ShipDamageState, j: Record<string, unknown>): void {
  // Known again also after limpets that left it unknown; before a Loadout there is no ship to speak of.
  const whole = s.loadoutAt || s.hull != null ? 1 : null;
  if (j.event === "RepairAll") {
    s.hull = whole;
    for (const p of s.parts) if (p.health != null || p.rebooted) healthOf(p, 1);
    // The vehicles in the hangar are repaired with the ship.
    for (const v of s.vehicles) if (v.state === "docked" && v.hull != null) v.hull = 1;
    return;
  }
  const items = (Array.isArray(j.Items) ? j.Items : [j.Item]).map((x) => (typeof x === "string" ? x.toLowerCase().replace(/^\$|_name;$/g, "") : ""));
  for (const it of items) {
    if (!it) continue;
    if (it === "hull") s.hull = whole;
    if (it === "all") shipDamageRepair(s, { event: "RepairAll" });
    for (const p of s.parts) if (p.item === it && (p.health != null || p.rebooted)) healthOf(p, 1);
  }
}

/** What the pages get of it: nothing while there was no Loadout. */
export const shipDamageShown = (s: ShipDamageState): ShipDamageState | null => (s.loadoutAt ? { ...s, hangars: undefined } : null);

/** Another ship, or a rebuy (`rebuy`): nothing is known until its Loadout but what each ship carries, and after a rebuy not how whole that is. */
export function shipDamageForget(s: ShipDamageState, rebuy = false): void {
  const hangars = stowed(s);
  if (rebuy && s.shipId != null) for (const v of hangars[s.shipId]?.vehicles ?? []) Object.assign(v, { hull: null, hullAt: null });
  Object.assign(s, newShipDamage(), { hangars });
}

/** A part's colour: one a reboot brought back is hurt, however little is known of it. */
export const partTier = (p: ShipPart): ReturnType<typeof healthTier> => (p.rebooted ? "warn" : healthTier(p.health));

/** How bad a health is, for the colours: whole, worn (under 80 %), damaged (under 50 %). */
export function healthTier(h: number | null): "ok" | "warn" | "bad" | "unknown" {
  if (h == null) return "unknown";
  if (h < 0.5) return "bad";
  if (h < 0.8) return "warn";
  return "ok";
}

function hydrateVehicles(raw: unknown): ShipVehicle[] {
  const kinds: VehicleKind[] = ["srv", "fighter", "slv"];
  const states: ShipVehicle["state"][] = ["out", "docked", "destroyed"];
  return (Array.isArray(raw) ? raw : [])
    .filter(
      (v): v is ShipVehicle =>
        !!v && typeof v === "object" && typeof (v as ShipVehicle).key === "string" && kinds.includes((v as ShipVehicle).kind),
    )
    .slice(0, MOST_VEHICLES)
    .map((v) => ({
      key: v.key,
      kind: v.kind,
      type: str(v.type),
      name: str(v.name) ?? v.key,
      state: states.includes(v.state) ? v.state : "docked",
      // Still there with nothing left: an earlier version gave a new one the lost one's hull.
      hull: v.hull === 0 && v.state !== "destroyed" ? null : num(v.hull),
      hullAt: str(v.hullAt),
      pilot: v.pilot === "you" || v.pilot === "crew" ? v.pilot : null,
      ...(num(v.id) != null ? { id: v.id } : {}),
    }));
}

export function hydrateShipDamage(raw: unknown): ShipDamageState {
  const s = newShipDamage();
  if (!raw || typeof raw !== "object") return s;
  const o = raw as Record<string, unknown>;
  s.ship = str(o.ship);
  s.shipId = num(o.shipId);
  s.shipName = str(o.shipName);
  s.shipIdent = str(o.shipIdent);
  s.hull = num(o.hull);
  s.hullAt = str(o.hullAt);
  s.loadoutAt = str(o.loadoutAt);
  s.parts = (Array.isArray(o.parts) ? o.parts : [])
    .filter((p): p is ShipPart => !!p && typeof p === "object" && typeof (p as ShipPart).slot === "string" && typeof (p as ShipPart).item === "string")
    .map((p) => ({ slot: p.slot, item: p.item, label: String(p.label ?? p.item), group: p.group, health: num(p.health), ...(p.rebooted === true ? { rebooted: true as const } : {}) }));
  s.vehicles = hydrateVehicles(o.vehicles);
  for (const [id, h] of Object.entries((o.hangars ?? {}) as Record<string, Partial<ShipHangar> | null>))
    s.hangars![id] = { ship: str(h?.ship), vehicles: hydrateVehicles(h?.vehicles) };
  s.inVehicle = s.vehicles.some((v) => v.key === o.inVehicle) ? (o.inVehicle as string) : null;
  s.fighterType = str(o.fighterType);
  return s;
}
