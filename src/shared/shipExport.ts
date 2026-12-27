/**
 * A ship as EDSY, Inara and the other outfitting tools read it (owner 2026-12-13: "since we are using EDSY here, can we
 * also make it cross-compatible? like have the same export option as they do"): the game's own `Loadout` event,
 * rebuilt from what the Engineering tab keeps of it, and SLEF (the Ship Loadout Exchange Format: a list of
 * `{ header: { appName, appVersion, appURL }, data: <Loadout> }`), which EDSY's export writes and EDSY and Inara import.
 *
 * Kept per module: slot, item, on, priority, health, value and the engineering with the journal's own symbols
 * (BlueprintName, ExperimentalEffect, each modifier's Label / Value / OriginalValue / LessIsGood / ValueStr): every
 * field EDSY's and Coriolis's journal readers take. Not kept, so not written: the ship's masses, jump range, rebuy,
 * fuel capacity and the weapons' ammunition (EDSY works them out from the modules).
 */
import type { EngModule, EngShip } from "./engineeringState.js";

export const SLEF_APP = { appName: "EDEXO Compare", appURL: "https://github.com/bahuckel/EDEXO" } as const;

type Obj = Record<string, unknown>;

function moduleOf(m: EngModule): Obj {
  const o: Obj = { Slot: m.slot, Item: m.item, On: m.on };
  if (m.priority != null) o.Priority = m.priority;
  if (m.health != null) o.Health = m.health;
  if (m.value != null) o.Value = m.value;
  const e = m.engineering;
  if (e) {
    const eng: Obj = {};
    if (e.engineer) eng.Engineer = e.engineer;
    if (e.engineerId != null) eng.EngineerID = e.engineerId;
    if (e.blueprintId != null) eng.BlueprintID = e.blueprintId;
    eng.BlueprintName = e.blueprint;
    eng.Level = e.level;
    eng.Quality = e.quality;
    if (e.effect) eng.ExperimentalEffect = e.effect;
    if (e.effectName) eng.ExperimentalEffect_Localised = e.effectName;
    // None known: left out, so the reader works them out (Coriolis takes an empty list for a stock module).
    if (e.modifiers.length) eng.Modifiers = e.modifiers.map((x) => {
      const mod: Obj = { Label: x.label };
      if (x.text != null) mod.ValueStr = x.text;
      if (x.value != null) mod.Value = x.value;
      if (x.original != null) mod.OriginalValue = x.original;
      if (x.text == null) mod.LessIsGood = x.lessIsGood ? 1 : 0;
      return mod;
    });
    o.Engineering = eng;
  }
  return o;
}

/** The ship's last `Loadout` event as the game wrote it (the fields kept); null for a ship never boarded. */
export function loadoutEvent(ship: EngShip): Obj | null {
  if (!ship.modules?.length) return null;
  const o: Obj = {};
  if (ship.loadoutAt) o.timestamp = ship.loadoutAt;
  o.event = "Loadout";
  o.Ship = ship.type;
  o.ShipID = ship.id;
  o.ShipName = ship.name;
  o.ShipIdent = ship.ident;
  o.Modules = ship.modules.map(moduleOf);
  return o;
}

/** A build shown as a ship, as the same event: no time and no ship id, it is not a line of the game's. */
export function buildLoadout(build: EngShip): Obj | null {
  // Coriolis takes the priority as it stands, so a build that has none is at the first.
  const lo = loadoutEvent({ ...build, modules: build.modules?.map((m) => ({ ...m, priority: m.priority ?? 0 })) ?? null });
  if (!lo) return null;
  const { timestamp: _t, ShipID: _id, ...data } = lo;
  return data;
}

/** SLEF of Loadout events, as EDSY's export writes it (one entry per ship). */
export function slefOfLoadouts(loadouts: readonly Obj[], appVersion: string): string {
  return JSON.stringify(
    loadouts.map((lo) => {
      // "event":"Loadout" kept, as EDSY's own SLEF export writes it; the timestamp is the game's line's.
      const { timestamp: _t, ...data } = lo;
      return { header: { appName: SLEF_APP.appName, appVersion, appURL: SLEF_APP.appURL }, data };
    }),
  );
}

/** SLEF for the ships with known modules. */
export const slefOf = (ships: readonly EngShip[], appVersion: string): string => slefOfLoadouts(ships.map(loadoutEvent).filter((lo) => lo !== null), appVersion);
