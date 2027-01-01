/*
  The ship's side of the store (gameState.ts): its tank, drive, damage and assets from the journal, the live
  Status.json fuel, the next-jump target and the live NavRoute.json, as functions over the store (1.4.4 class refactor:
  moved out of GameStateStore unchanged; the class keeps one-line methods that call these).
*/
import type { AppSnapshot, JournalLine } from "../shared/types.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";
import { fsdFuelCargo, fsdFuelEngineerCraft, fsdFuelJump } from "../shared/fsdFuel.js";
import { fsdWearAfmu, fsdWearJump, fsdWearReboot, fsdWearRepair } from "../shared/fsdWear.js";
import { ownAssetsLine } from "../shared/ownAssets.js";
import { JUMPONIUM_EVENTS, jumponiumLine } from "../shared/jumponium.js";
import {
  shipDamageAfmu,
  shipDamageForget,
  shipDamageHull,
  shipDamageLimpet,
  shipDamageReboot,
  shipDamageRepair,
  shipDamageSold,
  shipDamageSynthesis,
} from "../shared/shipDamage.js";
import { moduleAttrs, shipCombatStats } from "../shared/shipStats.js";
import { jumpRangeJump } from "../shared/jumpRange.js";
import { bodyKey } from "../shared/bodyKey.js";
import { nextShipFlight } from "./shipInSystem.js";
import { shipStatsData } from "./shipStatsData.js";
import type { GameStateStore } from "./gameState.js";

/**
 * Status.json's cargo for a jump made at `iso`, or null: only when it was read within five minutes of the
 * jump (a live one). The game writes no `Cargo` line after a ship swap (owner's history: 0 of 92), so
 * without this a swapped-in ship learnt nothing until the next login; a replayed old jump never gets
 * today's cargo (code review, 2026-10-14).
 */
function liveCargoAt(s: GameStateStore, iso: string | null | undefined): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (s.liveStatusCargoT == null || s.liveStatusCargoAtMs == null || !Number.isFinite(t)) return null;
  return Math.abs(t - s.liveStatusCargoAtMs) <= 5 * 60_000 ? s.liveStatusCargoT : null;
}

/** Synthesis FSD injections (Name as the journal writes it) → their range boost for the next jump. */
const FSD_INJECTION: Record<string, number> = { "FSD Basic": 1.25, "FSD Standard": 1.5, "FSD Premium": 2 };

/**
 * The flown ship's armour in points, from its modules and their engineering (shared/shipStats.ts). Null when it cannot be
 * known: a ship never boarded in these journals, or one with a part too new for EDEXO's table.
 */
function flownShipArmour(s: GameStateStore): number | null {
  const ship = s.shipDamage.shipId != null ? s.engineering.ships[String(s.shipDamage.shipId)] : undefined;
  const data = ship?.modules ? shipStatsData() : null;
  if (!ship?.modules || !data) return null;
  const modules = ship.modules.map((m) => ({ slot: m.slot, item: m.item, on: m.on, modifiers: m.engineering?.modifiers ?? [] }));
  const plates = modules.filter((m) => m.slot === "Armour" || m.item.includes("hullreinforcement"));
  if (!plates.some((m) => m.slot === "Armour") || plates.some((m) => !moduleAttrs(data, m))) return null;
  return shipCombatStats(data, ship.type, modules)?.armour || null;
}

/** A journal line's word on the main tank (see `lastFuelMainT`). */
export function noteJournalFuel(s: GameStateStore, event: string, line: Record<string, unknown>, ts: string | null): void {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  let t: number | null | undefined;
  if (event === "LoadGame" || event === "FSDJump") t = num(line.FuelLevel);
  else if (event === "FuelScoop") t = num(line.Total);
  else if (event === "ReservoirReplenished") t = num(line.FuelMain);
  else if (event === "RefuelAll") t = s.loadoutFuelMainCapacityT;
  else if (event === "RefuelPartial") {
    const add = num(line.Amount);
    t = add != null && s.lastFuelMainT != null ? Math.min(s.loadoutFuelMainCapacityT ?? Infinity, s.lastFuelMainT + add) : null;
  } else if (event === "ShipyardSwap" || event === "ShipyardNew" || event === "Died") t = null;
  else return;
  s.lastFuelMainT = t ?? null;
  s.lastFuelAt = t != null ? ts : null;
}

/**
 * The ship's part of a journal line, for every line after Commander / LoadGame / Loadout have returned (store.apply):
 * the hold, engineering, repairs, the hull, a supercharge, own assets, materials, the body the ship is at, its flight
 * state, a jump's range and fuel, and when each system was arrived in.
 */
export function noteShipLine(s: GameStateStore, event: string | undefined, line: JournalLine, ts: string): void {
  const raw = line as Record<string, unknown>;
  // The hold, for the fuel model's jump mass (fsdFuel.ts cargoT); another ship's or after a death: unknown.
  if (event === "Cargo") fsdFuelCargo(s.fsdFuel, raw);
  // An engineer's roll changes the drive and the mass at once; the next Loadout comes at the next login (fsdFuel.ts).
  if (event === "EngineerCraft") fsdFuelEngineerCraft(s.fsdFuel, raw);
  if (event === "ShipyardSwap" || event === "ShipyardNew" || event === "Died") s.fsdFuel.cargoT = null;
  if (event === "Repair" || event === "RepairAll") {
    fsdWearRepair(s.fsdWear, raw);
    shipDamageRepair(s.shipDamage, raw);
  }
  // The Ship HUD (shared/shipDamage.ts): the hull live, the limpets' and the AFMU's mends; another ship or a rebuy until
  // its Loadout.
  if (event === "HullDamage") shipDamageHull(s.shipDamage, raw);
  if (event === "RepairDrone") shipDamageLimpet(s.shipDamage, raw, flownShipArmour(s));
  if (event === "Synthesis") shipDamageSynthesis(s.shipDamage, raw);
  if (event === "AfmuRepairs") {
    shipDamageAfmu(s.shipDamage, raw);
    fsdWearAfmu(s.fsdWear, raw);
  }
  if (event === "RebootRepair") {
    shipDamageReboot(s.shipDamage, raw);
    fsdWearReboot(s.fsdWear, raw);
  }
  if (event === "ShipyardSwap" || event === "ShipyardNew" || event === "Died") shipDamageForget(s.shipDamage, event === "Died");
  if (event === "SellShipOnRebuy" || event?.startsWith("Shipyard")) shipDamageSold(s.shipDamage, raw);
  // Supercharged at a neutron star or white dwarf: the next jump only (the fuel pump costs it as such).
  if (event === "JetConeBoost") {
    const b = raw.BoostValue;
    s.jetConeBoost = typeof b === "number" && b > 1 ? b : null;
  } else if (event === "Synthesis" && FSD_INJECTION[String(raw.Name ?? "")]) {
    // An FSD injection boosts the next jump the same way (×1.25 / ×1.5 / ×2): its fuel is for length / boost
    // (review 2026-12-10: the jump view read up to ~5× high after an injection).
    s.jetConeBoost = FSD_INJECTION[String(raw.Name)]!;
  } else if (event === "FSDJump" || event === "CarrierJump" || event === "LoadGame" || event === "Died") s.jetConeBoost = null;
  if (typeof event === "string" && (event.startsWith("Carrier") || event.startsWith("ColonisationSystemClaim")))
    ownAssetsLine(s.ownAssets, raw);
  if (JUMPONIUM_EVENTS.has(event as string)) jumponiumLine(s.jumponium, raw);

  /*
    Which body the ship is at: the arrival body on a jump or a load, then whatever it approaches,
    drops out of supercruise at, lands on, or maps (a DSS is fired from beside the body). The System
    card's "you are here" (Discord batch O-E2), the ship's proximity and the Scan route's start read it.
  */
  if (
    (event === "FSDJump" ||
      event === "CarrierJump" ||
      event === "Location" ||
      event === "ApproachBody" ||
      event === "SupercruiseExit" ||
      event === "Touchdown" ||
      event === "SAAScanComplete") &&
    typeof line.SystemAddress === "number" &&
    typeof raw.BodyID === "number"
  ) {
    s.currentBodyKey = bodyKey(line.SystemAddress as number, raw.BodyID as number);
    s.shipEventMs = Date.parse(ts) || s.shipEventMs;
  }
  const flight = nextShipFlight(event as string, raw, s.shipFlight);
  if (flight !== s.shipFlight) {
    s.shipFlight = flight;
    s.shipEventMs = Date.parse(ts) || s.shipEventMs;
  }

  if (event === "FSDJump") {
    const fu = raw.FuelUsed;
    const jd = raw.JumpDist;
    if (typeof jd === "number") jumpRangeJump(s.jumpRange, jd, raw.BoostUsed);
    fsdFuelJump(s.fsdFuel, raw, s.fsdFuel.cargoT ?? liveCargoAt(s, ts));
    fsdWearJump(s.fsdWear, raw);
    if (typeof fu === "number" && Number.isFinite(fu) && fu > 0 && typeof jd === "number" && Number.isFinite(jd) && jd > 0) {
      s.lastFsdJumpFuelUsedT = fu;
      s.lastFsdJumpDistLy = jd;
    }
  }

  if ((event === "FSDJump" || event === "CarrierJump" || event === "Location") && typeof line.SystemAddress === "number") {
    s.systemVisitedAt.set(line.SystemAddress, ts);
    const jt = s.lastJumpTarget;
    if (event === "FSDJump" && jt?.starClass && jt.systemAddress === line.SystemAddress) {
      s.systemStarClass.set(line.SystemAddress, jt.starClass);
    }
  }
}

/** Live `Status.json` fuel — returns true when main/reserve changed (for snapshot push). */
export function applyLiveShipFuel(s: GameStateStore, mainT: number | null, reserveT: number | null, cargoT?: number | null): boolean {
  s.liveStatusFuelMainT = mainT;
  // A closed game's leftover Status.json says nothing new: the journal had the last word (and its time).
  if (mainT != null && Number.isFinite(mainT) && mainT >= 0 && s.gameRunning !== false) {
    s.lastFuelMainT = mainT;
    s.lastFuelAt = new Date().toISOString();
  }
  s.liveStatusFuelReserveT = reserveT;
  if (cargoT !== undefined) {
    s.liveStatusCargoT = cargoT;
    s.liveStatusCargoAtMs = cargoT != null ? Date.now() : null;
  }
  const key =
    mainT != null && reserveT != null && Number.isFinite(mainT) && Number.isFinite(reserveT)
      ? `${mainT.toFixed(4)}|${reserveT.toFixed(4)}`
      : "x";
  if (key === s.lastLiveShipFuelPushKey) return false;
  s.lastLiveShipFuelPushKey = key;
  return true;
}

/**
 * The next-jump card's target, best source first (owner, 2026-09-13):
 * 1. a hyperspace jump in progress (`StartJump`);
 * 2. the system locked in the nav panel (`FSDTarget`), known long before the countdown;
 * 3. the next hop after the current system in the live `NavRoute.json`;
 * 4. the system just arrived in, only when nothing further is plotted.
 * No hold after arriving: the owner wants the next star on screen the moment the jump ends.
 */
export function nextJumpTarget(s: GameStateStore): NonNullable<AppSnapshot["jumpTarget"]> | null {
  const jt = s.lastJumpTarget;
  if (jt && !jt.arrived) return { ...jt, source: "jump", likelyFirstFootfall: null };
  const cur = s.currentSystemAddress;
  const ft = s.fsdTarget;
  if (ft && ft.systemAddress !== cur) {
    return {
      starSystem: ft.starSystem,
      systemAddress: ft.systemAddress,
      starClass: ft.starClass,
      at: ft.at,
      arrived: false,
      source: "target",
      likelyFirstFootfall: null,
    };
  }
  const hop = navRouteNextHop(s);
  if (hop) return hop;
  if (!jt) return null;
  // A carrier can have taken the ship on since: the last jump's system is not where the ship is then.
  const { destination, ...last } = jt;
  const there = destination && jt.systemAddress === cur;
  return { ...last, source: "jump", likelyFirstFootfall: null, ...(there ? { destination: true } : {}) };
}

/** The hop after the current system in the live route; the first hop when the route starts elsewhere. */
function navRouteNextHop(s: GameStateStore): NonNullable<AppSnapshot["jumpTarget"]> | null {
  const r = s.liveNavRoute;
  if (!r || r.length === 0) return null;
  const cur = s.currentSystemAddress;
  const i = r.findIndex((w) => w.systemAddress === cur);
  const w = i >= 0 ? r[i + 1] : r[0] && r[0].systemAddress !== cur ? r[0] : r[1];
  if (!w) return null;
  return {
    starSystem: w.starSystem,
    systemAddress: w.systemAddress,
    starClass: w.starClass ?? "",
    at: "",
    arrived: false,
    source: "route",
    likelyFirstFootfall: null,
  };
}

/** Live `NavRoute.json` — returns true when the plotted route changed (for snapshot push). */
export function applyLiveNavRoute(s: GameStateStore, waypoints: NavRouteWaypointDTO[] | null, writtenAt?: string | null): boolean {
  s.liveNavRouteFile = waypoints;
  const at = writtenAt ? Date.parse(writtenAt) : NaN;
  s.liveNavRouteFileAtMs = Number.isFinite(at) ? at : null;
  return refreshLiveNavRoute(s);
}

/**
 * Whether `NavRoute.json` is the route the game is flying: the system locked by the last FSDTarget sits in it with
 * as many jumps left as the line says. A re-plot does not always rewrite the file (owner, 2026-11-01: a neutron
 * route, then the same trip re-plotted without neutron jumps; FSDTarget named a system off the old route with 8
 * jumps left, the file kept the 7-system neutron route, and the HUD's next jump went back to where he had come
 * from). Only an FSDTarget newer than the file can say so: a plot to the system already locked writes the file and
 * no new FSDTarget, and the older line's count belongs to the route before (owner's next re-plot, same day).
 * Nothing to check against (no FSDTarget, or one without a route count): it agrees.
 */
function navRouteAgrees(s: GameStateStore, r: NavRouteWaypointDTO[]): boolean {
  const ft = s.fsdTarget;
  if (!ft || ft.remaining == null || r.length === 0) return true;
  const targetAt = Date.parse(ft.at);
  if (s.liveNavRouteFileAtMs != null && Number.isFinite(targetAt) && targetAt <= s.liveNavRouteFileAtMs) return true;
  const i = r.findIndex((w) => w.systemAddress === ft.systemAddress);
  return i >= 0 && r.length - i === ft.remaining;
}

/** The route as used, from the file and the last FSDTarget; true when it changed (for snapshot push). */
export function refreshLiveNavRoute(s: GameStateStore): boolean {
  const file = s.liveNavRouteFile;
  // No file read yet (a journal replay's FSDTarget lines): nothing to check, nothing to push.
  if (file === null && s.lastLiveNavRoutePushKey === null) return false;
  let waypoints = file;
  if (file && file.length > 0) {
    const fileKey = `${s.liveNavRouteFileAtMs ?? ""}|${file.map((w) => w.systemAddress).join(":")}`;
    if (!navRouteAgrees(s, file)) {
      s.rejectedNavRouteKey = fileKey;
      waypoints = null;
    } else if (s.fsdTarget?.remaining != null) {
      s.rejectedNavRouteKey = null;
    } else if (s.rejectedNavRouteKey === fileKey) {
      // No target to judge it now (spent on arrival): the same file stays wrong.
      waypoints = null;
    }
  }
  s.liveNavRoute = waypoints;
  const key =
    waypoints && waypoints.length > 0
      ? waypoints.map((w) => `${w.systemAddress}`).join(":")
      : waypoints === null
        ? "null"
        : "empty";
  if (key === s.lastLiveNavRoutePushKey) return false;
  s.lastLiveNavRoutePushKey = key;
  return true;
}
