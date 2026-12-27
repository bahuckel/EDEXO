/**
 * Carriers & Stations > Looking for: goods, a ship or a module, and the nearest stations that sell it. The names are
 * the catalogue's (lookingForCatalog.gen.ts), which are Spansh's.
 */
import { GOODS, MODULES, SHIPS } from "./lookingForCatalog.gen.js";

export type LookingForKind = "goods" | "ships" | "modules";
export type PadWanted = "" | "M" | "L";

/** What a module may be narrowed to; "" is any. */
export interface ModuleVariant {
  size: string;
  rating: string;
  /** F fixed, G gimballed, T turreted. */
  mount: string;
}

export interface LookingForRow {
  station: string;
  system: string;
  type: string;
  carrier: boolean;
  pad: "L" | "M" | "S" | "";
  distanceLy: number;
  distanceLs: number | null;
  /**
   * What it sells of it: one entry for a good or a ship, one for each variant of a module, the cheapest first; of
   * several goods one each, as they were asked for, with its stock.
   */
  offers: { label: string; price: number | null; stock?: number | null }[];
  /** Goods: tonnes in stock; of several, the least. */
  stock: number | null;
  /** When somebody last saw that market, shipyard or outfitting. */
  updatedAt: string | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface LookingForDTO {
  from: { x: number; y: number; z: number };
  rows: LookingForRow[];
  /** Who gave the rows. */
  sources: ("EDEXO-API" | "Spansh")[];
  /** EDEXO-API alone was asked, and this far is all it answers for; null when Spansh was, which looks everywhere. */
  withinLy: number | null;
  /** A source that did not answer. */
  errors: string[];
}

export const ARMOUR = "Armour";
export const MOUNTS: Readonly<Record<string, string>> = { F: "Fixed", G: "Gimballed", T: "Turreted" };

const listOf = (kind: LookingForKind): readonly string[] => (kind === "ships" ? SHIPS : (kind === "goods" ? GOODS : MODULES).map(([name]) => name));
const names: Partial<Record<LookingForKind, ReadonlySet<string>>> = {};
/** Whether the catalogue has it: nothing else is ever asked for. */
export function isKnownName(kind: LookingForKind, name: string): boolean {
  return (names[kind] ??= new Set(listOf(kind))).has(name);
}

/** As many goods may be looked for at one station together. */
export const GOODS_AT_ONCE = 6;

/** The catalogue's goods in "steel, titanium": the nearest name for each part, once; a part without one is left out. */
export function goodsInList(text: string): string[] {
  const best = text.split(",").flatMap((part) => (part.trim() ? (findInCatalogue("goods", part)[0]?.name ?? []) : []));
  return [...new Set(best)].slice(0, GOODS_AT_ONCE);
}

/** The game's symbol of a good, for EDEXO-API; "" when it is not known. */
export const goodsSymbol = (name: string): string => GOODS.find(([n]) => n === name)?.[2] ?? "";

const parse = (v: string): ModuleVariant => ({ size: v[0] ?? "", rating: v[1] ?? "", mount: v[2] ?? "" });
export function variantsOf(name: string): ModuleVariant[] {
  const m = MODULES.find(([n]) => n === name);
  return m?.[2] ? m[2].split(" ").map(parse) : [];
}
export const fits = (v: ModuleVariant, want: ModuleVariant): boolean =>
  (!want.size || v.size === want.size) && (!want.rating || v.rating === want.rating) && (!want.mount || v.mount === want.mount);

export const isArmour = (name: string): boolean => MODULES.some(([n, group]) => n === name && group === ARMOUR);

export interface Found {
  name: string;
  group: string;
  /** Modules: what the words narrowed it to ("7a power distributor", "2 gimballed pulse"). */
  variant?: ModuleVariant;
}

const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const NO_VARIANT: ModuleVariant = { size: "", rating: "", mount: "" };

/** The words a search box holds, taken apart: a size, a class ("7a"), a mount, and the rest to find in the name. */
function readWords(text: string): { words: string[]; variant: ModuleVariant } {
  const variant = { ...NO_VARIANT };
  const words = plain(text)
    .split(" ")
    .filter((w) => {
      const v = /^([0-8])([a-i])?$/.exec(w);
      const mount = w.length > 2 ? Object.entries(MOUNTS).find(([, m]) => m.toLowerCase().startsWith(w))?.[0] : undefined;
      if (v) [variant.size, variant.rating] = [v[1]!, (v[2] ?? "").toUpperCase()];
      else if (mount) variant.mount = mount;
      return w && !v && !mount;
    });
  return { words, variant };
}

/** How far a name is from what was typed: by the words it has besides, then by not starting with the first. */
function farness(name: string, words: readonly string[]): number {
  const n = plain(name);
  const besides = n.split(" ").filter((part) => !words.some((w) => part.startsWith(w))).length;
  return besides * 2 + Number(!n.startsWith(words[0]!));
}

/** The catalogue's entries the words are in, the nearest first; everything when there are none. */
export function findInCatalogue(kind: LookingForKind, text: string): Found[] {
  const all: Found[] = kind === "ships" ? SHIPS.map((name) => ({ name, group: "" })) : (kind === "goods" ? GOODS : MODULES).map(([name, group]) => ({ name, group }));
  const { words, variant } = kind === "modules" ? readWords(text) : { words: plain(text).split(" ").filter(Boolean), variant: NO_VARIANT };
  const narrowed = kind === "modules" && !!(variant.size || variant.rating || variant.mount);
  const hits = all.filter(({ name }) => {
    const n = plain(name);
    if (!words.every((w) => n.includes(w))) return false;
    return !narrowed || variantsOf(name).some((v) => fits(v, variant));
  });
  if (words.length) hits.sort((a, b) => farness(a.name, words) - farness(b.name, words));
  return narrowed ? hits.map((h) => ({ ...h, variant })) : hits;
}
