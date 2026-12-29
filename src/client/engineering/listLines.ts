/**
 * A shopping list line against the commander's ships as they are now (owner 2026-12-15: "engineering included for
 * 1.4.7"; Fable review 2026-12-15, by the reader: a line was not tied to a module, so after a roll the old line stayed,
 * "Add what is left" plus an EDSY build of the same ship counted the same modules twice, and with four shield boosters
 * adding one marked all four). A line tied to a fitted module (ship, slot and the module in it) counts its grades from
 * that module when the list is totalled: the rolls that landed come off, and once the module reaches the line's grade
 * (or has the line's effect) the line is done and goes. A line whose module is not there (the ship not boarded since the
 * journals begin, or sold; another module or none in the slot: a build's module to fit first) and a line not tied to a
 * module count as they were added.
 */
import { useEffect } from "react";
import type { EngCarrierKind, EngModule, EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { shipSlots } from "@shared/shipSlots";
import type { EngData, EngReply } from "./engData";
import { moduleKey, type ListItem } from "./useEngineering";

/** The slots kept for one use, as the game names them ("Cargo01" on the Panther Clipper Mk II). */
const KEPT_FOR: Record<string, string> = { cargo: "cargo", passenger: "passenger", limpetcontroller: "limpet controller", fighterbay: "vehicle bay", military: "military" };

/**
 * A slot in words for a list line, so that four boosters are four lines that say which ("utility 3"); "" for core slots.
 * With the ship's type, the slot's own size: some are larger than their name says (the Type-7's Slot03_Size5 is a 6).
 */
export function slotWords(slot: string, ship?: string): string {
  let m = /^TinyHardpoint(\d+)$/i.exec(slot);
  if (m) return `utility ${Number(m[1])}`;
  m = /^(Huge|Large|Medium|Small)(Mining)?Hardpoint(\d+)$/i.exec(slot);
  if (m) return `${m[1]!.toLowerCase()} ${m[2] ? "mining " : ""}hardpoint ${Number(m[3])}`;
  const size = ship ? shipSlots(ship)?.get(slot.toLowerCase())?.size : undefined;
  m = /^Slot(\d+)_Size(\d+)$/i.exec(slot);
  if (m) return `slot ${Number(m[1])} (size ${size ?? m[2]})`;
  m = /^([a-z]+)(\d+)$/i.exec(slot);
  const use = m ? KEPT_FOR[m[1]!.toLowerCase()] : undefined;
  if (m && use) return `${use} slot ${Number(m[2])}${size ? ` (size ${size})` : ""}`;
  return "";
}

/** A ship as the engineering pages name it: its own name, else its type's. */
export const shipWords = (s: Pick<EngShip, "name" | "type">): string => s.name || shipTypeName(s.type);

/** A ship with its type when it has a name of its own ("Nox Aeterna · Caspian Explorer"), as the drop-downs list it. */
const shipLabel = (s: Pick<EngShip, "name" | "type" | "typeName">): string =>
  `${shipWords(s)}${s.name ? ` · ${s.typeName ?? shipTypeName(s.type)}` : ""}`;

/** A ship in a drop-down, which takes only text: with "[FC]" or "[SC]" behind the name of one stored on a carrier. */
export const shipOption = (s: Pick<EngShip, "name" | "type" | "typeName">, carrier: EngCarrierKind | null): string =>
  `${shipLabel(s)}${carrier ? ` [${CARRIER_TAG[carrier]}]` : ""}`;

export const CARRIER_TAG: Record<EngCarrierKind, string> = { fleet: "FC", squadron: "SC" };

/**
 * "Increased Range G4–5 (Frame Shift Drive)", "… G5 …" for one grade (it read "G5–5"), or "… G5 (the rest) …" for the
 * rest of a grade not done.
 */
export function blueprintLabel(data: EngData, ref: string, mtype: string, from: number, to: number): string {
  const name = data.blueprints[ref]?.name ?? ref;
  const typeName = data.moduleTypes[mtype]?.name ?? mtype;
  return `${name} ${to > from + 1 ? `G${from + 1}–${to}` : to > from ? `G${to}` : `G${to} (the rest)`} (${typeName})`;
}

const where = (ship: Pick<EngShip, "name" | "type">, slot: string): string => {
  const w = slotWords(slot, ship.type);
  return ` · ${shipWords(ship)}${w ? `, ${w}` : ""}`;
};

/** An item made that module's line: the ship, the slot and the module, and the line names the ship and the slot. */
export function tiedTo(it: ListItem, ship: Pick<EngShip, "id" | "name" | "type">, m: Pick<EngModule, "slot" | "item">): ListItem {
  return { ...it, ship: ship.id, slot: m.slot, item: m.item, label: `${it.label}${where(ship, m.slot)}` };
}

export interface LiveLine {
  /** The line as it counts now: a module's grades from the module as it is (the label says so too). */
  it: ListItem;
  /** The module reached the line's grade, or has its effect: nothing is left to do. */
  done: boolean;
  /**
   * For a module's line: false when the ship's slot holds another module or none (a build's module not fitted yet, or
   * one taken out), so the line counts as it was added; null when that cannot be told (not a module's line, or the
   * ship not boarded since the journals begin, or not owned any more).
   */
  fitted: boolean | null;
}

/** A line against the module it is for, as that module is now. */
export function liveLine(data: EngData, reply: EngReply | null, it: ListItem): LiveLine {
  if (!moduleKey(it) || (it.kind !== "blueprint" && it.kind !== "effect")) return { it, done: false, fitted: null };
  const ship = reply?.state.ships[String(it.ship)];
  if (!ship?.modules) return { it, done: false, fitted: null };
  const m = ship.modules.find((x) => x.slot === it.slot);
  if (!m || (it.item && m.item !== it.item)) return { it, done: false, fitted: false };
  const e = m.engineering;
  if (it.kind === "effect") return { it, done: !!e?.effect && e.effect.toLowerCase() === it.ref.toLowerCase(), fitted: true };
  // Another blueprint on the module starts from the start (as a build read against the ship does: planImport.ts).
  const same = e != null && e.blueprint.toLowerCase() === it.ref.toLowerCase();
  const from = same ? e.level : 0;
  const quality = same ? e.quality : 1;
  const to = it.to ?? 1;
  const rest = from > 0 && quality < 1;
  const done = from > to || (from === to && !rest);
  const live: ListItem = { ...it, from, label: `${blueprintLabel(data, it.ref, it.mtype ?? "", from, to)}${where(ship, m.slot)}` };
  if (rest) live.quality = quality;
  else delete live.quality;
  return { it: live, done, fitted: true };
}

/**
 * A module's line whose module reached its grade (or has its effect) goes from the saved list (owner 2026-12-15: lines
 * go when done). Only where the list can be saved (the PC, the list read); the phone only leaves them out of the view.
 */
export function usePruneDone(items: readonly ListItem[], save: (next: ListItem[]) => void, data: EngData | null, reply: EngReply | null, canSave: boolean): void {
  useEffect(() => {
    if (!canSave || !data || !reply) return;
    const keep = items.filter((it) => !liveLine(data, reply, it).done);
    if (keep.length < items.length) save(keep);
  }, [items, save, data, reply, canSave]);
}
