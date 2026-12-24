/** Ship types as the journal writes them ("federation_dropship_mkii") -> their names in the game. */
export const SHIP_NAMES: Record<string, string> = {
  sidewinder: "Sidewinder", eagle: "Eagle", hauler: "Hauler", adder: "Adder", viper: "Viper Mk III",
  viper_mkiv: "Viper Mk IV", cobramkiii: "Cobra Mk III", cobramkiv: "Cobra Mk IV", cobramkv: "Cobra Mk V",
  type6: "Type-6 Transporter", type7: "Type-7 Transporter", type8: "Type-8 Transporter", type9: "Type-9 Heavy",
  type9_military: "Type-10 Defender", lakonminer: "Type-11 Prospector", asp: "Asp Explorer", asp_scout: "Asp Scout",
  vulture: "Vulture", empire_trader: "Imperial Clipper", empire_courier: "Imperial Courier", empire_eagle: "Imperial Eagle",
  cutter: "Imperial Cutter", federation_dropship: "Federal Dropship", federation_dropship_mkii: "Federal Assault Ship",
  federation_gunship: "Federal Gunship", federation_corvette: "Federal Corvette", orca: "Orca", ferdelance: "Fer-de-Lance",
  python: "Python", python_nx: "Python Mk II", anaconda: "Anaconda", krait_mkii: "Krait Mk II", krait_light: "Krait Phantom",
  mamba: "Mamba", diamondback: "Diamondback Scout", diamondbackxl: "Diamondback Explorer", dolphin: "Dolphin",
  independant_trader: "Keelback", typex: "Alliance Chieftain", typex_2: "Alliance Crusader", typex_3: "Alliance Challenger",
  belugaliner: "Beluga Liner", mandalay: "Mandalay", corsair: "Corsair", explorer_nx: "Caspian Explorer",
  panthermkii: "Panther Clipper Mk II", smallcombat01_nx: "Kestrel Mk II", mediumtransport01: "Lynx Highliner",
  mediumsmuggler01: "Copperhead", anacondamkii: "Anaconda Mk II", independent_fighter: "Taipan", federation_fighter: "F63 Condor",
  empire_fighter: "GU-97", testbuggy: "SRV Scarab", combat_multicrew_srv_01: "SRV Scorpion",
};

/** A ship type's name; an unknown one's id in words ("new_ship_mk2" -> "New Ship Mk2"). */
export function shipTypeName(id: string | null | undefined): string {
  if (!id) return "";
  return SHIP_NAMES[id.toLowerCase()] ?? id.replace(/_/g, " ").replace(/(^|\s)\w/g, (c) => c.toUpperCase());
}

export type PadSize = "S" | "M" | "L";

/**
 * The landing pad each ship needs (EDEXO Trader, plan-1.4.8 item 21: the ship found by itself). Not listed: the
 * fighters and SRVs (they never dock) and ships newer than this table, which count as large (`shipPad`).
 */
export const SHIP_PADS: Record<string, PadSize> = {
  sidewinder: "S", eagle: "S", hauler: "S", adder: "S", viper: "S", viper_mkiv: "S", cobramkiii: "S", cobramkiv: "S",
  cobramkv: "S", vulture: "S", empire_courier: "S", empire_eagle: "S", dolphin: "S", diamondback: "S", diamondbackxl: "S",
  smallcombat01_nx: "S",
  asp: "M", asp_scout: "M", ferdelance: "M", krait_mkii: "M", krait_light: "M", mamba: "M", python: "M", python_nx: "M",
  type6: "M", type8: "M", lakonminer: "M", federation_dropship: "M", federation_dropship_mkii: "M",
  federation_gunship: "M", independant_trader: "M", typex: "M", typex_2: "M", typex_3: "M", mandalay: "M", corsair: "M",
  mediumtransport01: "M", mediumsmuggler01: "M",
  type7: "L", type9: "L", type9_military: "L", empire_trader: "L", cutter: "L", federation_corvette: "L", orca: "L",
  anaconda: "L", belugaliner: "L", explorer_nx: "L", panthermkii: "L", anacondamkii: "L",
};

/** A ship type's pad; an unknown type's is large (a large pad fits every ship, so no station is offered it can't use). */
export function shipPad(id: string | null | undefined): PadSize {
  return (id && SHIP_PADS[id.toLowerCase()]) || "L";
}
