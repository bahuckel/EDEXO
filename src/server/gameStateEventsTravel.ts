/**
 * GameStateStore's journal handlers for the commander and the ship's travel: the on-foot journal context, Commander,
 * LoadGame and Loadout, jumps, targets, Location and supercruise exit (split out of gameStateEvents.ts, 1.4.4 §4: moves
 * only).
 */
import type { JournalLine } from "../shared/types.js";
import { getProjectRoot } from "./paths.js";
import { clearPersistedOrganicSampleSession } from "./organicSampleSessionFile.js";
import { fsdFuelLoadout } from "../shared/fsdFuel.js";
import { fsdWearLoadout } from "../shared/fsdWear.js";
import { shipDamageLoadout } from "../shared/shipDamage.js";
import { jumpRangeLoadout } from "../shared/jumpRange.js";
import { endUnfinishedRuns } from "./gameStateExobio.js";
import { journalLineBodyDisplayName, journalLineMatchesBodyIds } from "./gameStateHelpers.js";
import type { GameStateStore } from "./gameState.js";
import { noteShipLine } from "./eyeHeight.js";

const FOOT_JOURNAL_BUFFER_MAX = 600;

/**
 * Append after each `apply` (in `finally`) so the buffer contains only lines **before** the next event. It is cut back
 * once it holds twice as many as count: moving them all up at every line took a tenth of a whole history's reading.
 */
export function appendFootJournalContext(store: GameStateStore, line: JournalLine): void {
  const b = store.footJournalContextBuffer;
  b.push(line);
  if (b.length >= 2 * FOOT_JOURNAL_BUFFER_MAX) b.splice(0, b.length - FOOT_JOURNAL_BUFFER_MAX);
}

/** The lines that count: the last {@link FOOT_JOURNAL_BUFFER_MAX}. */
export function footJournalContext(store: GameStateStore): JournalLine[] {
  return store.footJournalContextBuffer.slice(-FOOT_JOURNAL_BUFFER_MAX);
}

const oldestThatCounts = (store: GameStateStore): number =>
  Math.max(0, store.footJournalContextBuffer.length - FOOT_JOURNAL_BUFFER_MAX);

/** Nearest prior journal line (same system + body id) that carries a `Body` or `BodyName` string. */
export function findRecentJournalBodyName(store: GameStateStore, systemAddress: number, bodyId: number): string | null {
  for (let i = store.footJournalContextBuffer.length - 1, oldest = oldestThatCounts(store); i >= oldest; i--) {
    const jl = store.footJournalContextBuffer[i]!;
    if (!journalLineMatchesBodyIds(jl, systemAddress, bodyId)) continue;
    const nm = journalLineBodyDisplayName(jl);
    if (nm) return nm;
  }
  return null;
}

/** Nearest prior line in the same system with a non-empty `StarSystem` string. */
export function findRecentJournalStarSystem(store: GameStateStore, systemAddress: number): string | null {
  for (let i = store.footJournalContextBuffer.length - 1, oldest = oldestThatCounts(store); i >= oldest; i--) {
    const jl = store.footJournalContextBuffer[i]!;
    if (typeof jl.SystemAddress !== "number" || jl.SystemAddress !== systemAddress) continue;
    const ss = jl.StarSystem;
    if (typeof ss === "string" && ss.trim()) return ss.trim();
  }
  return null;
}

/** `Commander` — one of apply()'s event handlers. */
export function onCommander(store: GameStateStore, line: JournalLine): void {
  const fid = (line as Record<string, unknown>).FID;
  if (typeof fid === "string" && fid.trim()) store.commanderFid = fid.trim();
  const nm = (line as Record<string, unknown>).Name;
  if (typeof nm === "string" && nm.trim()) store.commanderName = nm.trim();
  return;
}

/** `LoadGame` — one of apply()'s event handlers. */
export function onLoadGame(store: GameStateStore, line: JournalLine): void {
  const cmd = line.Commander as string | undefined;
  if (typeof cmd === "string" && cmd.trim()) store.commanderName = cmd.trim();
  const fid = (line as Record<string, unknown>).FID;
  if (typeof fid === "string" && fid.trim()) store.commanderFid = fid.trim();
  const fc = (line as Record<string, unknown>).FuelCapacity;
  if (typeof fc === "number" && Number.isFinite(fc) && fc > 0) {
    store.loadoutFuelMainCapacityT = fc;
  }
  return;
}

/** `Loadout` — one of apply()'s event handlers. */
export function onLoadout(store: GameStateStore, line: JournalLine): void {
  // The ship type for the learned eye height (eyeHeight.ts), from a replayed Loadout too.
  noteShipLine(line);
  const mjr = (line as Record<string, unknown>).MaxJumpRange;
  const shipId = (line as Record<string, unknown>).ShipID;
  fsdFuelLoadout(store.fsdFuel, line as Record<string, unknown>);
  fsdWearLoadout(store.fsdWear, line as Record<string, unknown>);
  shipDamageLoadout(store.shipDamage, line as Record<string, unknown>);
  jumpRangeLoadout(
    store.jumpRange,
    typeof shipId === "number" ? shipId : null,
    typeof mjr === "number" && Number.isFinite(mjr) && mjr > 0 ? mjr : null,
  );
  if (typeof mjr === "number" && Number.isFinite(mjr) && mjr > 0) {
    store.loadoutMaxJumpRangeLy = mjr;
  }
  // EDEXO Trader (plan-1.4.8 item 21): the ship and its hold, found by themselves.
  const l = line as Record<string, unknown>;
  if (typeof l.Ship === "string" && l.Ship.trim()) {
    store.loadoutShipType = l.Ship.trim().toLowerCase();
    store.loadoutShipName = typeof l.ShipName === "string" && l.ShipName.trim() ? l.ShipName.trim() : null;
    store.loadoutCargoCapacityT = typeof l.CargoCapacity === "number" && Number.isFinite(l.CargoCapacity) && l.CargoCapacity >= 0 ? l.CargoCapacity : null;
  }
  const fc = (line as Record<string, unknown>).FuelCapacity;
  if (fc && typeof fc === "object") {
    const o = fc as Record<string, unknown>;
    const main = o.Main;
    const res = o.Reserve;
    if (typeof main === "number" && Number.isFinite(main) && main > 0) {
      store.loadoutFuelMainCapacityT = main;
    }
    if (typeof res === "number" && Number.isFinite(res) && res >= 0) {
      store.loadoutFuelReserveCapacityT = res;
    }
  }
  return;
}

/**
 * Leaving the body. The game drops a half-collected sample the moment the ship leaves the planet, and
 * the HUD should fold with it rather than keep showing a radar for ground that is no longer underfoot
 * — the owner saw the tracker stay open through a jump. `Status.json` cannot tell us this on its own:
 * it keeps reporting a latitude from orbit.
 */
export function leaveBody(store: GameStateStore): void {
  store.overlayTouchdownBodyKey = null;
  store.exoOrganicTracker = null;
  // Without a run in memory too: while the journals are read at a start, it is still only in its file.
  clearPersistedOrganicSampleSession(getProjectRoot());
  endUnfinishedRuns(store);
}

/** `FSDJump` / `CarrierJump` — one of apply()'s event handlers. */
export function onFSDJumpEtc(store: GameStateStore, line: JournalLine, ts: string, event: string): void {
  const sys = line.StarSystem as string;
  const addr = line.SystemAddress as number;
  // Both leave the body: a carrier jump never reached the wipe in apply(), which ran after this
  // handler had returned (plan 2.4, Fable S3).
  leaveBody(store);
  if (event === "FSDJump" && typeof addr === "number") {
    // The next-jump card: the target is reached (held for a minute), the nav lock is spent.
    if (
      store.lastJumpTarget &&
      (store.lastJumpTarget.systemAddress === addr || !store.lastJumpTarget.systemAddress)
    ) {
      /*
        The route's last stop: the game locks the next system during each jump on the way, so on arrival its last
        FSDTarget is still this system only when nothing follows, and that line counted one jump left.
      */
      const lock = store.fsdTarget?.systemAddress === addr ? store.fsdTarget : null;
      store.lastJumpTarget = {
        ...store.lastJumpTarget,
        arrived: true,
        ...(lock?.remaining != null && lock.remaining <= 1 ? { destination: true } : {}),
      };
    }
    if (store.fsdTarget && store.fsdTarget.systemAddress === addr) {
      store.fsdTarget = null;
      store.refreshLiveNavRoute();
    }
  }
  if (sys && typeof addr === "number") {
    // No `WasDiscovered` read here: jump events do not carry it. See
    // `mainStarWasDiscoveredBySystem`, which is filled from `Scan` instead.
    store.viewingSystemAddress = null;
    store.setPositionFromLine(line);
    store.notePopulation(line, ts);
    store.setLocation(sys, addr);
  }
  return;
}

/** `FSDTarget` — one of apply()'s event handlers. */
export function onFSDTarget(store: GameStateStore, line: JournalLine, ts: string): void {
  const rj = (line as Record<string, unknown>).RemainingJumpsInRoute;
  if (typeof rj === "number" && Number.isFinite(rj)) {
    store.remainingJumpsInRoute = Math.max(0, Math.floor(rj));
  }
  const name = typeof line.Name === "string" ? line.Name : "";
  const addr = typeof line.SystemAddress === "number" ? line.SystemAddress : 0;
  const starClass = typeof line.StarClass === "string" ? line.StarClass : "";
  if (name)
    store.fsdTarget = {
      starSystem: name,
      systemAddress: addr,
      starClass,
      at: ts,
      ...(typeof rj === "number" && Number.isFinite(rj) ? { remaining: Math.max(0, Math.floor(rj)) } : {}),
    };
  // NavRoute.json is checked against the new target (gameState.ts navRouteAgrees).
  store.refreshLiveNavRoute();
  if (name && addr) {
    store.targetedSystems.set(addr, { name, starClass });
    store.boxelsRevision++;
  }
  return;
}

/** `Location` — one of apply()'s event handlers. */
export function onLocation(store: GameStateStore, line: JournalLine, ts: string): void {
  const sys = line.StarSystem as string;
  const addr = line.SystemAddress as number;
  if (sys && typeof addr === "number") {
    store.setPositionFromLine(line);
    store.notePopulation(line, ts);
    /*
      In another system it is an arrival, as a jump is (plan 2.4, Fable S9): a respawn, a rescue or a
      relog after a carrier move lands here with no FSDJump. Let go of the system the app was pointed
      at and close the one left, or the tabs stay on the old place. A relog where the commander
      already was changes nothing.
    */
    if (store.currentSystemAddress !== null && store.currentSystemAddress !== addr) {
      store.viewingSystemAddress = null;
      store.setLocation(sys, addr);
    } else {
      store.setLocation(sys, addr);
    }
  }
  return;
}

/** `SupercruiseExit` — one of apply()'s event handlers. */
export function onSupercruiseExit(store: GameStateStore, line: JournalLine, ts: string): void {
  const body = typeof line.Body === "string" ? line.Body.trim() : "";
  const at = Date.parse(ts);
  if (body && Number.isFinite(at)) store.scExitAt = { at, body };
  return;
}
