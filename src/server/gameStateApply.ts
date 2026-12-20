/*
  One journal line into the store: the event dispatch of GameStateStore.apply, and the position a line carries
  (gameState.ts), as functions over the store (1.4.4 class refactor: moved out of GameStateStore unchanged, the events
  in the same order; the class keeps one-line methods that call these). The handlers themselves live in
  gameStateEvents*.ts, gameStateSales.ts and gameStateShip.ts.
*/
import { ENGINEERING_EVENTS, engineeringLine } from "../shared/engineeringState.js";
import { JUMPONIUM_EVENTS, jumponiumLine } from "../shared/jumponium.js";
import type { JournalLine } from "../shared/types.js";
import { shipDamageVehicle } from "../shared/shipDamage.js";
import { cockpitJournalLine } from "../shared/cockpitCards.js";
import * as journalEvents from "./gameStateEvents.js";
import * as explorationSales from "./gameStateSales.js";
import * as ship from "./gameStateShip.js";
import type { GameStateStore } from "./gameState.js";

export function apply(s: GameStateStore, line: JournalLine): void {
  const event = line.event;
  const ts = (line.timestamp as string) ?? new Date().toISOString();
  s.lastEventIso = ts;
  if (event) journalEvents.noteAboard(s, event, line);
  // The jump under way ends with the arrival, or with anything that puts the ship somewhere else (the HUD's jump view).
  if (s.hyperspaceJump && (event === "FSDJump" || event === "Location" || event === "LoadGame" || event === "Died" || event === "Resurrect" || event === "Shutdown"))
    s.hyperspaceJump = null;

  try {
    // The ship's SRVs, fighters and the Nomad (1.3.1): launched, docked, lost, rebuilt, taken over. First, because
    // LoadGame and others return early below.
    shipDamageVehicle(s.shipDamage, line as Record<string, unknown>);
    // EDEXO's cockpit cards: the system, comms, the INFO log (before the early returns below too).
    cockpitJournalLine(s.cockpitCards, line as Record<string, unknown>);
    // The tank's last known level, before LoadGame and others return early below.
    if (event) ship.noteJournalFuel(s, event, line as Record<string, unknown>, ts);
    // The Engineering tab (shared/engineeringState.ts): every owned ship and its modules, engineers, suits, the
    // locker. Here, before LoadGame and Loadout return early below.
    if (event && ENGINEERING_EVENTS.has(event) && engineeringLine(s.engineering, line as Record<string, unknown>)) s.engineeringRev++;
    // The hold (Cargo.json) and an empty ShipLocker line (ShipLocker.json) are read by GET /api/engineering, and so are the
    // material counts (the Laboratory's, below): a pick-up, trade, synthesis or reward moves them (Fable review K2).
    else if (event === "Cargo" || event === "ShipLocker" || (event && JUMPONIUM_EVENTS.has(event))) s.engineeringRev++;
    // The Laboratory's fitted AFMUs come from Loadout too, which never reached it below (found 2026-12-13).
    if (event === "Loadout") jumponiumLine(s.jumponium, line as Record<string, unknown>);
    if (event === "Commander") return journalEvents.onCommander(s, line);

    if (event === "LoadGame") return journalEvents.onLoadGame(s, line);

    if (event === "Loadout") return journalEvents.onLoadout(s, line);
    // The tank, drive, damage, assets, the body the ship is at and its flight state (gameStateShip.ts).
    ship.noteShipLine(s, event, line, ts);

    if (event === "FSDJump" || event === "CarrierJump") return journalEvents.onFSDJumpEtc(s, line, ts, event);

    if (event === "FSDTarget") return journalEvents.onFSDTarget(s, line, ts);

    if (event === "Location") return journalEvents.onLocation(s, line, ts);

    if (event === "SupercruiseExit") return journalEvents.onSupercruiseExit(s, line, ts);

    if (event === "CodexEntry") return journalEvents.onCodexEntry(s, line, ts);

    if (event === "FSSSignalDiscovered") return journalEvents.onFssSignalNsp(s, line);

    if (event === "FSSDiscoveryScan") return journalEvents.onFSSDiscoveryScan(s, line);

    if (event === "FSSAllBodiesFound") return journalEvents.onFSSAllBodiesFound(s, line);

    if (event === "FSSBodySignals") return journalEvents.onFSSBodySignals(s, line, ts);

    if (event === "SAASignalsFound") return journalEvents.onSAASignalsFound(s, line, ts);

    if (event === "SAAScanComplete") return journalEvents.onSAAScanComplete(s, line, ts);

    if (event === "Touchdown") return journalEvents.onTouchdown(s, line, ts);

    if (event === "StartJump" || event === "SupercruiseEntry") {
      journalEvents.leaveBody(s);
      if (event === "StartJump" && line.JumpType === "Hyperspace") {
        const starSystem = typeof line.StarSystem === "string" ? line.StarSystem : "";
        const systemAddress = typeof line.SystemAddress === "number" ? line.SystemAddress : 0;
        const starClass = typeof line.StarClass === "string" ? line.StarClass : "";
        if (starSystem) {
          s.lastJumpTarget = { starSystem, systemAddress, starClass, at: ts, arrived: false };
          // The target's place now: a one-jump route's NavRoute.json is emptied ~6 s into the jump (NavRouteClear).
          const hop = (s.liveNavRoute ?? []).find((w) => (systemAddress ? w.systemAddress === systemAddress : w.starSystem === starSystem));
          s.hyperspaceJump = {
            starSystem,
            systemAddress,
            starClass,
            at: ts,
            ...(line.Taxi === true ? { taxi: true } : {}),
            ...(hop ? { targetPos: [hop.starPos[0], hop.starPos[1], hop.starPos[2]] as [number, number, number] } : {}),
            ...(s.liveStatusFuelMainT != null ? { fuelT0: s.liveStatusFuelMainT } : {}),
            ...(s.liveStatusCargoT != null ? { cargoT0: s.liveStatusCargoT } : {}),
          };
        }
      }
    }

    if (event === "Liftoff") return journalEvents.onLiftoff(s);

    if (event === "ScanBaryCentre") return journalEvents.onScanBaryCentre(s, line, ts);

    if (event === "Scan") return journalEvents.onScan(s, line, ts);

    if (event === "ScanOrganic") return journalEvents.onScanOrganic(s, line, ts);

    if (event === "Embark" || event === "Embarked") return journalEvents.onEmbarkEtc(s);

    if (event === "Disembark" || event === "Disembarked") return journalEvents.onDisembarkEtc(s, line);

    if (event === "Died") return journalEvents.onDied(s);

    if (event === "SellOrganicData") return explorationSales.onSellOrganicData(s, line);

    if (event === "SellExplorationData" || event === "MultiSellExplorationData") return explorationSales.onSellExplorationDataEtc(s, line, event);
  } finally {
    journalEvents.appendFootJournalContext(s, line);
  }
}

/** Read `StarPos` off a journal line, when it carries one. */
export function setPositionFromLine(s: GameStateStore, line: JournalLine): void {
  const p = (line as Record<string, unknown>).StarPos;
  if (!Array.isArray(p) || p.length < 3) return;
  const [x, y, z] = p as unknown[];
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") return;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  s.commanderPos = { x, y, z };
  const addr = (line as Record<string, unknown>).SystemAddress;
  if (typeof addr === "number" && Number.isFinite(addr)) {
    s.systemPositions.set(addr, { x, y, z });
  }
}
