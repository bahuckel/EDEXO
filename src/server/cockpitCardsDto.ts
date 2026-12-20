/**
 * The HUD channel's cockpitCards (shared/cockpitCards.ts): the store's card state with the ship, its tanks and the
 * interior chosen in the launcher (skin.ini, server/hudSkin.ts; read again only when the file changed).
 */
import { statSync } from "node:fs";
import type { CockpitCardsDTO } from "../shared/cockpitCards.js";
import type { GameStateStore } from "./gameState.js";
import { hudSkinFile, readHudSkin } from "./hudSkin.js";

let seen: { file: string; mtime: number; interior: string } | null = null;

/** The interior in skin.ini ("game" without the file). */
export function currentInterior(file = hudSkinFile()): string {
  if (!file) return "game";
  let mtime = -1;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    return "game";
  }
  if (seen && seen.file === file && seen.mtime === mtime) return seen.interior;
  const interior = readHudSkin(file).interior;
  seen = { file, mtime, interior };
  return interior;
}

export function cockpitCardsDto(store: GameStateStore, interior = currentInterior()): CockpitCardsDTO {
  const c = store.cockpitCards;
  return {
    system: c.system,
    comms: c.comms,
    info: c.info,
    status: c.status,
    interior,
    ship: store.loadoutShipType,
    shipName: store.loadoutShipName,
    fuelCapT: { main: store.loadoutFuelMainCapacityT, reserve: store.loadoutFuelReserveCapacityT },
  };
}
