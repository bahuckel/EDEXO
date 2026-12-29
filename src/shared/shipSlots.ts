/**
 * Every ship's slots, as the game names them in its Loadout (EDSY's eddb.js; the names agree with the journals of the
 * fourteen ship types tried). Slots of one kind take the same modules: the outfitting tools fill them in another order
 * than the game, so a module may only be looked for in another slot of its own kind, never in one of another size.
 */

/** Hardpoints by size / utility mounts / military slots by size / optional internals by size / the power plant's size. */
const SIZES: Record<string, string> = {
  adder: "211/2//3322111/3",
  anaconda: "43332211/8/5/766655544421/8",
  anacondamkii: "4333311/8/55/877655544321/8",
  asp: "221111/4//65333221/5",
  asp_scout: "2211/3//5433221/4",
  belugaliner: "22222/6//666655433331/6",
  cobramkiii: "2211/2//44422211/4",
  cobramkiv: "22111/2//4444332211/4",
  cobramkv: "22211/4//544433321/4",
  corsair: "333222/4//6665554321/7",
  cutter: "4332222/8/55/8866655431/8",
  diamondback: "2211/4//333211/4",
  diamondbackxl: "322/4//44332211/4",
  dolphin: "11/3//544322211/4",
  eagle: "111/1/2/321111/2",
  empire_courier: "222/4//33222111/4",
  empire_eagle: "211/1/2/321111/3",
  empire_trader: "3322/4//7764433221/6",
  explorer_nx: "3222222/6//76655554432111/8",
  federation_corvette: "4432211/8/55/77766554431/8",
  federation_dropship: "32222/4/44/665543321/6",
  federation_dropship_mkii: "3322/4/44/5543221/6",
  federation_gunship: "3222211/4/444/665221/6",
  ferdelance: "42222/6//544211/6",
  hauler: "1/2//332111/2",
  independant_trader: "2211/3//5543221/4",
  krait_light: "3322/4//655533321/7",
  krait_mkii: "33322/4//665543321/7",
  lakonminer: "32221111/4//666555543211/6",
  mamba: "43311/6//543221/6",
  mandalay: "222211/4//6544332111/5",
  mediumsmuggler01: "332222/4//6655554421/6",
  mediumtransport01: "32222/4//6665544321/5",
  orca: "322/4//655543221/5",
  panthermkii: "3322221111/6//887766655421/8",
  python: "33322/4//6665543321/7",
  python_nx: "333322/6//643211/6",
  sidewinder: "11/2//221111/2",
  smallcombat01_nx: "33311/4/4/5432221/5",
  type6: "11/3//655443221/3",
  type7: "1111/4//766665553321/5",
  type8: "211111/4//766655421/5",
  type9: "22211/4//88765443321/6",
  type9_military: "333322211/8/55/8765443321/8",
  typex: "332111/4/444/654221/6",
  typex_2: "322111/4/444/6533221/6",
  typex_3: "3222111/4/444/6633221/6",
  viper: "2211/2/3/332111/3",
  viper_mkiv: "2211/2/3/44322111/4",
  vulture: "33/4/5/5421111/4",
};

/** The optional internals the game does not number 1, 2, 3 with their own size (a slot enlarged later keeps its old name). */
const INTERNAL_NAMES: Record<string, string> = {
  anaconda: "Slot01_Size7 Slot02_Size6 Slot03_Size6 Slot04_Size6 Slot05_Size5 Slot06_Size5 Slot07_Size5 Slot08_Size4 Slot09_Size4 Slot10_Size4 Slot13_Size2 Slot14_Size1",
  anacondamkii: "Slot01_Size8 Slot02_Size7 Slot03_Size7 Cargo01 Slot04_Size5 Slot05_Size5 Slot06_Size5 Slot07_Size4 Slot08_Size4 Slot09_Size3 Slot10_Size2 Slot11_Size1",
  asp_scout: "Slot01_Size4 Slot02_Size4 Slot03_Size3 Slot04_Size3 Slot05_Size2 Slot06_Size2 Slot07_Size1",
  empire_trader: "Slot00_Size7 Slot01_Size7 Slot02_Size6 Slot03_Size4 Slot04_Size4 Slot05_Size3 Slot06_Size3 Slot07_Size2 Slot08_Size2 Slot09_Size1",
  federation_dropship: "Slot00_Size6 Slot01_Size6 Slot02_Size5 Slot03_Size5 Slot04_Size4 Slot05_Size3 Slot06_Size3 Slot09_Size2 Slot10_Size1",
  independant_trader: "Slot01_Size5 Slot02_Size5 Slot03_Size3 Slot04_Size3 Slot05_Size2 Slot06_Size2 Slot07_Size1",
  lakonminer: "Slot01_Size6 Slot02_Size6 Slot03_Size6 Slot04_Size5 Slot05_Size5 LimpetController01 FighterBay01 Slot06_Size4 Slot07_Size3 Slot08_Size2 Slot09_Size1 Slot10_Size1",
  mediumtransport01: "Slot01_Size6 Passenger01 Passenger02 Passenger03 Slot02_Size5 Slot03_Size4 Slot04_Size4 Slot05_Size3 Slot06_Size2 Slot07_Size1",
  panthermkii: "Cargo01 Slot01_Size8 Cargo02 Slot02_Size7 Slot03_Size6 Slot04_Size6 Slot05_Size6 Slot06_Size5 Slot07_Size5 Slot08_Size4 Slot09_Size2 Slot10_Size1",
  type6: "Slot00_Size6 Slot01_Size5 Slot02_Size5 Slot03_Size4 Slot04_Size4 Slot05_Size3 Slot06_Size2 Slot07_Size2 Slot08_Size1",
  type7: "Slot00_Size7 Slot00_Size6 Slot01_Size6 Slot02_Size6 Slot03_Size5 Slot04_Size5 Slot05_Size4 Slot06_Size4 Slot07_Size2 Slot08_Size2 Slot09_Size2 Slot09_Size1",
  type9: "Slot00_Size8 Slot01_Size8 Slot02_Size7 Slot03_Size6 Slot04_Size5 Slot05_Size4 Slot06_Size4 Slot07_Size3 Slot08_Size3 Slot11_Size2 Slot12_Size1",
  type9_military: "Slot01_Size8 Slot02_Size7 Slot03_Size6 Slot04_Size5 Slot05_Size4 Slot06_Size4 Slot07_Size3 Slot08_Size3 Slot11_Size2 Slot12_Size1",
  vulture: "Slot01_Size5 Slot02_Size4 Slot03_Size2 Slot05_Size1 Slot06_Size1 Slot07_Size1 Slot08_Size1",
};

/** The hardpoints that are not numbered 1, 2, 3 within their size, in EDSY's order. */
const HARDPOINT_NAMES: Record<string, string> = {
  explorer_nx: "LargeHardpoint1 MediumHardpoint6 MediumHardpoint5 MediumHardpoint1 MediumHardpoint2 MediumHardpoint3 MediumHardpoint4",
  lakonminer:
    "LargeMiningHardpoint1 MediumMiningHardpoint1 MediumMiningHardpoint2 MediumHardpoint3 SmallMiningHardpoint1 SmallHardpoint2 SmallHardpoint3 SmallHardpoint4",
  type8: "MediumHardpoint1 SmallHardpoint1 SmallHardpoint2 SmallHardpoint4 SmallHardpoint5 SmallHardpoint6",
};

export interface ShipSlot {
  slot: string;
  /** Slots of one kind take the same modules ("slot5", "mediumhardpoint", "cargo6"). */
  kind: string;
  /** 0 for a utility mount. */
  size: number;
}

const WORDS = ["Tiny", "Small", "Medium", "Large", "Huge"];
const pad = (n: number) => String(n).padStart(2, "0");
/** "Slot04_Size5" -> "slot", "LargeMiningHardpoint1" -> "largemininghardpoint", "Cargo01" -> "cargo". */
const stem = (slot: string) => slot.replace(/\d+(_Size\d+)?$/i, "").toLowerCase();

const cache = new Map<string, ReadonlyMap<string, ShipSlot> | null>();

/** The ship's slots by name in lower case, in the game's order; null for a ship the table does not have. */
export function shipSlots(type: string): ReadonlyMap<string, ShipSlot> | null {
  const ship = type.toLowerCase();
  const had = cache.get(ship);
  if (had !== undefined) return had;
  const row = SIZES[ship];
  if (!row) {
    cache.set(ship, null);
    return null;
  }
  const [hard = "", utility = "0", military = "", internal = ""] = row.split("/");
  const out = new Map<string, ShipSlot>();
  const add = (slot: string, size: number, sized: boolean) => out.set(slot.toLowerCase(), { slot, kind: sized ? `${stem(slot)}${size}` : stem(slot), size });
  const hardNames = HARDPOINT_NAMES[ship]?.split(" ");
  const counted = [0, 0, 0, 0, 0];
  [...hard].forEach((c, i) => add(hardNames?.[i] ?? `${WORDS[Number(c)]}Hardpoint${++counted[Number(c)]!}`, Number(c), false));
  for (let i = 1; i <= Number(utility); i++) add(`TinyHardpoint${i}`, 0, false);
  const names = INTERNAL_NAMES[ship]?.split(" ");
  [...internal].forEach((c, i) => add(names?.[i] ?? `Slot${pad(i + 1)}_Size${c}`, Number(c), true));
  [...military].forEach((c, i) => add(`Military${pad(i + 1)}`, Number(c), true));
  cache.set(ship, out);
  return out;
}

/** What a slot takes; by its name alone when the table does not know the ship or the slot. */
export function slotKind(type: string, slot: string): string {
  const known = shipSlots(type)?.get(slot.toLowerCase());
  return known ? known.kind : `${stem(slot)}${/_Size(\d+)$/i.exec(slot)?.[1] ?? ""}`;
}

/** The size of the ship's power plant slot; null for a ship the table does not have. */
export function powerPlantSize(type: string): number | null {
  const n = Number(SIZES[type.toLowerCase()]?.split("/")[4]);
  return n > 0 ? n : null;
}
