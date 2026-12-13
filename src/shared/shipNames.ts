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
  panthermkii: "Panther Clipper Mk II", independent_fighter: "Taipan", federation_fighter: "F63 Condor",
  empire_fighter: "GU-97", testbuggy: "SRV Scarab", combat_multicrew_srv_01: "SRV Scorpion",
};

/** A ship type's name; an unknown one's id in words ("new_ship_mk2" -> "New Ship Mk2"). */
export function shipTypeName(id: string | null | undefined): string {
  if (!id) return "";
  return SHIP_NAMES[id.toLowerCase()] ?? id.replace(/_/g, " ").replace(/(^|\s)\w/g, (c) => c.toUpperCase());
}
