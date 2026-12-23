/**
 * Search over module types and engineers (owner 2026-12-20: "Module and name search for engineers"), and which
 * blueprints charge Merc Coin ("Marsha Hicks shows up in EDEXO but not Merc Coin").
 *
 * A module type matches on its name, the short names players use (fsd, afmu, mrp, dss...) and its blueprints' names;
 * an engineer on their name, base or system. Up to three letters match the start of a word ("las" finds Lasers, "pa"
 * does not find every "High Capacity"); longer text matches anywhere.
 */
import { MERC_WIP, type EngData } from "./engData";

/** The short names players use for a module type, by its key (engineering.json `moduleTypes`). */
const SHORT: Record<string, string> = {
  cfsd: "fsd",
  cfsdo: "fsd sco overcharged",
  ifsdb: "fsd booster gfsd guardian",
  ifsdi: "interdictor",
  iafmu: "afmu repair",
  ihrp: "hrp hull",
  imrp: "mrp",
  isrp: "srp",
  iscb: "scb",
  isg: "shield",
  usb: "booster",
  iss: "dss scanner",
  ifs: "scoop",
  cpp: "pp",
  cpd: "pd distro distributor",
  cbh: "armour armor hull",
  hmc: "mc multicannon",
  hfc: "frag shotgun",
  hpa: "pa plasma",
  hrg: "rail railgun",
  hmr: "missile seeker dumbfire",
  htp: "torpedo",
  hm: "mine",
  hmtl: "mining abrasion",
  uec: "ecm",
  ucl: "chaff",
  uhsl: "heat sink",
  upd: "pd point defence defense",
  ukws: "kws",
  ufsws: "fsws wake",
  ucs: "manifest cargo scanner",
  cs: "sensor",
  cls: "life support",
};

/** Lower-cased text, trimmed; "" matches everything. */
export function needleOf(q: string): string {
  return q.trim().toLowerCase();
}

/** True when `text` holds `needle`: at a word's start for up to three letters, anywhere for longer. */
export function textMatches(text: string, needle: string): boolean {
  if (!needle) return true;
  const t = text.toLowerCase();
  if (needle.length > 3) return t.includes(needle);
  return t.split(/[^a-z0-9]+/).some((w) => w.startsWith(needle));
}

/** A blueprint charges Merc Coin: its grades carry coins a roll, or its note says the module is MercGear. */
export function chargesMerc(data: EngData, mtype: string, blueprint: string): boolean {
  if (data.blueprints[blueprint]?.grades.some((g) => (g.merc ?? 0) > 0)) return true;
  return data.moduleTypes[mtype]?.notes?.[blueprint]?.kind === "merc";
}

/** It charges Merc Coin, and how many is not published yet: a plan cannot count them, and says so. */
export function mercUnpriced(data: EngData, mtype: string, blueprint: string): boolean {
  return chargesMerc(data, mtype, blueprint) && !data.blueprints[blueprint]?.grades.some((g) => (g.merc ?? 0) > 0);
}

export interface MercBlueprint {
  blueprint: string;
  name: string;
  grade: number;
  coins: (number | null)[];
  /** mercUnpriced. */
  wip: boolean;
}

/** The Merc Coin blueprints an engineer rolls on a module type, with the top grade and the coins a roll by grade. */
export function mercBlueprints(data: EngData, mtype: string, engineer: string): MercBlueprint[] {
  const t = data.moduleTypes[mtype];
  if (!t) return [];
  const out: MercBlueprint[] = [];
  for (const bp of t.blueprints) {
    const grade = t.engineers?.[bp]?.[engineer];
    if (!grade || !chargesMerc(data, mtype, bp)) continue;
    const grades = data.blueprints[bp]?.grades ?? [];
    out.push({ blueprint: bp, name: data.blueprints[bp]?.name ?? bp, grade, coins: grades.slice(0, grade).map((g) => g.merc ?? null), wip: mercUnpriced(data, mtype, bp) });
  }
  return out;
}

/** What a Merc Coin line says: "Scoop Rate Enhanced: G1 10, G2 15 … Merc Coin a roll". */
export function mercText(list: MercBlueprint[]): string {
  return list
    .map((m) => {
      if (m.wip) return `${m.name}: ${MERC_WIP}, how many a roll is not published yet`;
      const known = m.coins.map((c, i) => (c ? `G${i + 1} ${c}` : null)).filter(Boolean);
      return known.length ? `${m.name}: ${known.join(", ")} Merc Coin a roll` : `${m.name}: Merc Coin a roll (figures not known yet)`;
    })
    .join("\n");
}

/** A module type matches the search: its name, its short names, or one of its blueprints' names. */
export function moduleTypeMatches(data: EngData, mtype: string, needle: string): boolean {
  if (!needle) return true;
  const t = data.moduleTypes[mtype];
  if (!t) return false;
  const words = [t.name, SHORT[mtype] ?? "", ...t.blueprints.map((b) => data.blueprints[b]?.name ?? "")].join(" | ");
  return textMatches(words, needle);
}

/** An engineer matches the search by name, base or system. */
export function engineerMatches(data: EngData, name: string, needle: string): boolean {
  if (!needle) return true;
  const e = data.engineers[name];
  return textMatches([name, e?.base ?? "", e?.system ?? ""].join(" | "), needle);
}
