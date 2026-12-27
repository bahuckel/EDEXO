/**
 * What a system nobody has scanned likely holds: biology, Stratum Tectonicas, a landable world with an atmosphere, an
 * Earth-like, water or ammonia world, terraformables, a gas giant. The chances come from server/systemHolds.ts; the wording is here, the
 * same on the Boxels table, the HUD's next-jump grid and the System card.
 */
import type { AgePathName, BirthMassThird } from "./bioByAgePath.js";
import type { SystemAgeClass } from "./systemAgeClass.js";

/** `valuable`: an Earth-like, water or ammonia world. `tectonicas`: Stratum Tectonicas, the best paid common species. */
export type HoldKey = "bio" | "landAtm" | "valuable" | "elw" | "ww" | "aw" | "terra" | "gg" | "tectonicas";
export type HoldShares = Record<HoldKey, number>;

export interface SystemHolds extends HoldShares {
  /** The same shares over every system of the mass code. */
  average: HoldShares;
  /** The main star's group it goes by (a class letter, "neutron", "tTauri" …); absent when none is known or predicted. */
  star?: string;
  /** The star is a prediction, not seen. */
  predicted?: true;
  /** How its age is made and its star's birth mass, by its dice (shared/bioByAgePath.ts); absent for f to h. */
  path?: AgePathName;
  third?: BirthMassThird;
  /** The boxel's metallicity is in it. */
  metal?: true;
  /** The system's body count is in it (honked). */
  bodies?: number;
  /** The rings and belts the honk counted beside them; absent when not told. */
  nonBodies?: number;
  /** Bodies of it scanned so far (server/holdsLeft.ts): the chances are the rest's. */
  seen?: number;
  /** The kinds found among them. */
  found?: HoldKey[];
  /** Moved by how young the system is (shared/systemAgeClass.ts). */
  age?: SystemAgeClass;
}

/** A chance this much over the mass code's average is marked as likelier; this much under it as less likely. */
export const HOLDS_LIKELIER = 1.3;
export const HOLDS_LESS = 0.6;

/** From this chance on Stratum Tectonicas is named beside the chance of biology (about one system in ten). */
export const TECTONICAS_NAMED = 0.1;

export const holdsPct = (x: number): string => (x < 0.01 ? "< 1 %" : `${(x * 100).toFixed(x < 0.0995 ? 1 : 0)} %`);

/** The same as a cell shows it: "≈ 32 %", "< 1 %". */
export const holdsOdds = (x: number): string => (x < 0.01 ? holdsPct(x) : `≈ ${holdsPct(x)}`);

const STAR_WORDS: Record<string, string> = {
  neutron: "a neutron star",
  whiteDwarf: "a white dwarf",
  blackHole: "a black hole",
  tTauri: "a T Tauri star",
  herbig: "a Herbig Ae/Be star",
  wolfRayet: "a Wolf-Rayet star",
  giant: "a giant or carbon star",
};

/** "a K star, seen; the boxel's metallicity; the star's birth mass": what the chances of `h` go by. */
export function holdsBasis(h: SystemHolds): string {
  const star = h.star ? (STAR_WORDS[h.star] ?? `${/^[AFM]$/.test(h.star) ? "an" : "a"} ${h.star} star`) : null;
  return [
    star ? `its main star (${star}${h.predicted ? ", predicted" : ""})` : "",
    h.metal ? "the boxel's metallicity" : "",
    "its dice",
    h.bodies != null ? `its honk (${h.bodies} ${h.bodies === 1 ? "body" : "bodies"}${h.nonBodies != null ? `, ${h.nonBodies} rings and belts` : ""})` : "",
    h.seen != null ? "what is scanned so far" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

const against = (h: SystemHolds, k: HoldKey) => (h.found?.includes(k) ? "found" : `${holdsPct(h[k])} (${holdsPct(h.average[k])})`);

const howOften = (h: SystemHolds) =>
  h.seen != null
    ? `${h.seen} of ${h.bodies} bodies scanned. How often the rest of a system like it holds one (in brackets: any whole system of this mass code):`
    : "How often a system like it holds one (in brackets: any system of this mass code):";

/** The hover text on worth: a line a kind of world. */
export function worldsTitle(h: SystemHolds): string {
  return [
    howOften(h),
    `Earth-like, water or ammonia world ${against(h, "valuable")}: Earth-like ${against(h, "elw")}, water ${against(h, "ww")}, ammonia ${against(h, "aw")}`,
    `Terraformable world ${against(h, "terra")}`,
    `Told by ${holdsBasis(h)}.`,
  ].join("\n");
}

/** The hover text of the chance of biology. */
export function biologyTitle(h: SystemHolds): string {
  return [
    howOften(h),
    `Body with biology ${against(h, "bio")}`,
    `Stratum Tectonicas ${against(h, "tectonicas")}`,
    `Landable world with an atmosphere ${against(h, "landAtm")}`,
    `Told by ${holdsBasis(h)}.`,
  ].join("\n");
}

/** Where a chance sits against the mass code's average, for its colour. */
export function holdsBand(h: SystemHolds, k: HoldKey): "high" | "low" | undefined {
  const r = h.average[k] > 0 ? h[k] / h.average[k] : 1;
  return r >= HOLDS_LIKELIER ? "high" : r <= HOLDS_LESS ? "low" : undefined;
}
