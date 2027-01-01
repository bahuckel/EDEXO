/**
 * Boxels (guild tester report, 2026-09-30: "boxel scanning — easy to use, the end system number if
 * known, full system lookups, possible predictions of discoveries").
 *
 * A procedurally named system says where it sits: `Eol Prou AB-C d1-23` is system 23 of boxel
 * `AB-C d1` in the Eol Prou sector. Boxel scanning is flying every system of one boxel, -0 upwards.
 * The mass code (the letter, a to h) says how big the boxel's cube is and, roughly, what its stars are.
 */
import type { NotableKind } from "./notices.js";
import type { SystemDiceDTO } from "./systemDice.js";
import type { PlanetOdds } from "./planetOdds.js";
import type { HeliumRichDTO } from "./heliumRich.js";
import type { SystemAgeClass } from "./systemAgeClass.js";
import type { SystemHolds } from "./systemHolds.js";

export interface BoxelName {
  sector: string;
  /** `AB-C d1` */
  boxel: string;
  massCode: string;
  /** Every system of the boxel is `${prefix}${n}`. */
  prefix: string;
  /** The system number, when a whole system name was given. */
  index: number | null;
}

const PROCGEN = /^(.*\S)\s+([A-Z]{2}-[A-Z])\s+([a-h])(?:(\d+)-)?(\d+)?$/i;

/**
 * Any system of a boxel, or the boxel itself (`… AB-C d1-` or `… AB-C d1-0`), → the boxel. Null for a
 * catalogue name (HIP 1234, Sol), which belongs to no boxel.
 */
export function parseBoxel(raw: string): BoxelName | null {
  const s = raw.trim().replace(/-$/, "-0");
  const m = PROCGEN.exec(s);
  if (!m) return null;
  const [, sector, letters, mass, n1, n2] = m;
  const L = letters!.toUpperCase();
  const code = mass!.toLowerCase();
  // `d1-23`: boxel 1, system 23. `d23`: boxel 0 (the number is left out), system 23.
  const boxel = n1 !== undefined ? `${L} ${code}${n1}` : `${L} ${code}`;
  return {
    sector: sector!,
    boxel,
    massCode: code,
    prefix: n1 !== undefined ? `${sector} ${L} ${code}${n1}-` : `${sector} ${L} ${code}`,
    index: n2 !== undefined ? Number(n2) : null,
  };
}

/** The boxel's system number of a name, or null when the name is not in that boxel. */
export function boxelIndexOf(name: string, prefix: string): number | null {
  if (!name.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const rest = name.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
}

/**
 * Cube size and what the mass code's main stars are, as measured on the Spansh dump (2026-10-05,
 * shared/boxelRates.ts; the old rules of thumb had e, f and h wrong).
 */
export const MASS_CODES: Record<string, { cubeLy: number; hint: string }> = {
  a: { cubeLy: 10, hint: "brown dwarfs (T, Y and L: 91 % of main stars)" },
  b: { cubeLy: 20, hint: "M red dwarfs (95 %)" },
  c: { cubeLy: 40, hint: "K stars (73 %), some G and M" },
  d: { cubeLy: 80, hint: "F and A stars, some G, and neutron stars (13 %)" },
  e: { cubeLy: 160, hint: "B stars (51 %) and neutron stars (27 %)" },
  f: { cubeLy: 320, hint: "black holes (51 %) and B stars (31 %)" },
  g: { cubeLy: 640, hint: "O stars (42 %) and black holes (40 %)" },
  h: { cubeLy: 1280, hint: "black holes (44 %) and Wolf-Rayet stars (26 %)" },
};

export interface BoxelRowDTO {
  n: number;
  name: string;
  /** Visited and the journals gave its address. */
  systemAddress?: number;
  /** In the commander's journals. */
  visited: boolean;
  /** Visited: bodies he scanned there, of the FSS body count when known ("15/15"). */
  bodies?: { scanned: number; total: number | null };
  /** Visited: how many notable bodies the Notable card finds there. */
  notable?: number;
  /** In the galaxy index (EDSM / Spansh records): what grows there, as far as anyone logged. */
  known: {
    species: string[];
    bodyCount: number;
    /** Biological signals were seen there (an FSS or DSS), whether or not a species was logged. */
    signals: boolean;
  } | null;
}

export interface BoxelDTO {
  query: string;
  sector: string;
  boxel: string;
  massCode: string;
  cubeLy: number;
  prefix: string;
  /** The last system number listed: what was asked for, else the highest seen. */
  end: number;
  rows: BoxelRowDTO[];
  visitedCount: number;
  knownCount: number;
  /** The species recorded most often in this boxel: what the rest may hold. */
  common: { name: string; systems: number }[];
  /** The galaxy index is not loaded on this machine (no galaxy data): only the journals were read. */
  noIndex: boolean;
}

/** A prediction answers to every Star type filter key its {@link PredictedStarDTO.odds} give this share or more. */
export const ODDS_FILTER_FROM = 0.05;

/**
 * The arrival star a system's address predicts (shared/stellarClass.ts; owner, 2026-11-24): not seen by anyone.
 * The class is the one the star has while it is itself. What it is by now goes by the system's age, which is known
 * for a young system of mass code d or e (its own dice) and, for the others, once his scans have shown the boxel's
 * age window; with it the star's stage is told, without it only how often such a star is still itself.
 */
export interface PredictedStarDTO {
  /**
   * Mass codes d and e: how young the system is by its dice and its boxel's age window (shared/systemAgeClass.ts):
   * very young systems hold far fewer planets and less biology; the Bodies and Biology cells read it.
   */
  ageClass?: SystemAgeClass;
  /**
   * L, M, K, G, F, A, B or O: the class while the star is itself. With {@link noScoop}: "L/T/Y", the classes it most
   * likely has (which one is not told).
   */
  cls: string;
  /**
   * Mass code a: no class is told, only that the star is not scoopable (shared/stellarScoop.ts `notScoopableShare`);
   * `right` is how often that holds.
   */
  noScoop?: true;
  /**
   * How often the answer shown is right, as measured: the class (of the stars that are still themselves) when no
   * `stage` is told, else the stage.
   */
  right: number;
  /**
   * No `stage` told: how often the star is still itself. With no age known, the share of this mass code's arrival
   * stars that are (the rest are dead stars, giants, small stars in their place, T Tauri stars); with the age
   * known (`aged`), the share of "still itself" answers that are right.
   */
  alive?: number;
  /** Right for under 95 %: shown as likely, not as predicted. */
  likely?: boolean;
  /**
   * The class's digit ("G2"), 0 the hottest and 9 the coolest, and how often class and digit are both right: told from
   * nine times in ten (shared/stellarClassOdds.ts).
   */
  digit?: number;
  digitRight?: number;
  /**
   * The boxel's temperature factor (its metallicity) is known, which sharpens every star's class: from his own scans in
   * the boxel, or from other commanders' ("others", the app's file).
   */
  sharpened?: "scans" | "others";
  /**
   * What the answer stands on besides the address. The system's age: its own dice (a young system), the boxel's
   * age window from scans or its known stars ("base", {@link agedBy}), or every window a boxel at its height can have ("height": under 1,000 ly
   * from the galaxy's plane the disc's, from there the old boxels' wide one). Or the boxel replacing such stars at
   * any age: his scans in the boxel show it ("kind"), the boxels round it do (other commanders' scans or his:
   * "near"), or its place does (this close to Sol or to the galaxy's centre: "place"; in the void cross: "cross").
   */
  aged?: "dice" | "base" | "height" | "kind" | "near" | "place" | "cross";
  /**
   * With `aged` "base": what the window stands on besides his own scans, the ages other commanders scanned in the boxel
   * or the types of its known main stars. Absent: his own scans alone.
   */
  agedBy?: "ages" | "types";
  /**
   * The age says the star is no longer itself: a small star in its place, a giant, a white dwarf, a neutron star,
   * or (mass code e) a neutron star or black hole. Or the boxel replaces such stars: by small ones, and in mass code
   * e by young T Tauri stars ("tTauri"). Or (owner 2026-11-30: every star type a prediction) a Herbig Ae/Be star
   * (its own roll, mass codes e to h), a Wolf-Rayet star (mass code h) or a black hole (mass codes f to h), as the
   * likeliest of {@link odds}.
   */
  stage?: "small" | "giant" | "whiteDwarf" | "neutron" | "collapsed" | "tTauri" | "herbig" | "wolfRayet" | "blackHole";
  /**
   * Mass codes b and c, a young system (its age on its own dice): the share still a T Tauri star is in {@link odds}
   * (shared/stellarClass.ts YOUNG_T_TAURI), and the cell and hover text name it.
   */
  youngTTauri?: true;
  /**
   * What the star may be, as measured for stars like it (boxel-star-placement-23112026 §3z): Star type
   * filter keys (shared/galaxyTraits.ts STAR_CLASSES: "W", "AeBe", "C", "H", "O", "B", "SG" …) with their shares,
   * likeliest first, none under 1 %. Absent where the class or stage above is the whole answer.
   */
  odds?: { key: string; share: number }[];
  /**
   * The likeliest subtype, in the game's words: a Wolf-Rayet's ("WO", "WC", "WN", "WNC") or a mass code d giant's
   * ("CN", "M giant", "K giant").
   */
  sub?: string;
  /**
   * Mass code h, a young system of a dead boxel: the share of numbers with such a star that the game leaves out (they
   * are listed but are no system; shared/stellarTypes.ts H_GONE). Absent under 1 %.
   */
  gone?: number;
  /**
   * Mass codes f to h: what the boxel's known systems on path A or old show of its age window, which {@link odds}
   * stand on: their stars alive, dead (a black hole or neutron star among them), both ("mixed"), or only other stars
   * ("small": K, M, T Tauri …, a boxel that replaces its stars); "none": no such system known, so the odds are those of
   * every such boxel; "gap": the void cross replaces the star whatever the boxel shows (shared/heavyStarGap.ts).
   * Absent for the other mass codes.
   */
  ageSeen?: "alive" | "dead" | "mixed" | "small" | "none" | "gap";
  /**
   * The ages the system can have (from the windows its boxel can have) give more than one answer: the share that
   * give this one. Absent when they all do.
   */
  chance?: number;
  /** With `aged` "height" (or a window narrowed by one scan): which kind of window, the disc's or the wide one. */
  window?: "disc" | "wide";
  /**
   * How often such a star can be scooped (O, B, A, F, G, K, M, giants included), 0 to 1, as measured
   * (shared/scoopShare.ts): the Boxels table's scoop mark.
   */
  scoop?: number;
}

/**
 * The body count predictions against his scans in one boxel (plan-1.4.5 §1; shared/planetOdds.ts
 * checkBoxelBodies): every system he scanned whole, its honk against its dice alone and against what the table shows.
 */
export interface BoxelBodyCheckDTO {
  boxelId: string;
  checked: number;
  /** Mean miss a system (bodies), and the mean of predicted − real, by the dice alone. */
  dice: { miss: number; bias: number };
  /** The same for what the table shows (planets or none by its main star, sharpened by the boxel's other systems). */
  shown: { miss: number; bias: number };
}

/**
 * The star predictions of one boxel checked against his own scans (server/boxelStars.ts `boxelStarCheck`): of the
 * systems whose arrival star he scanned, how many would have been predicted right from his other scans in the
 * boxel, and the misses. `real`: the star's class while it is the one the system was born with, else "small",
 * "giant", "whiteDwarf", "neutron", "blackHole", "tTauri", "herbig" or "other".
 */
export interface BoxelStarCheckDTO {
  boxelId: string;
  checked: number;
  right: number;
  misses: { n: number; predicted: PredictedStarDTO; real: string }[];
}

/**
 * A boxel the commander is scanning (owner, 2026-09-30): he types its last system, the app lists -0
 * up to it and ticks off the ones he has flown as he goes. Kept in `edexo-boxels.json`.
 */
export interface SavedBoxelDTO {
  id: string;
  /** The name he typed, e.g. `Eol Prou AB-C d1-57`. */
  lastSystem: string;
  sector: string;
  boxel: string;
  prefix: string;
  /** The last system number: -0 to this. */
  end: number;
  addedAt: string;
  /** Systems -0..end in his journals. */
  flown: number;
  /** System numbers he marked skipped (not flown, still counted as done). */
  skipped: number[];
  /**
   * Systems -0..end not flown that a route he plotted passes through (NavRoute.json, kept by the
   * NavRoute finder): they exist, as far as the game's own plotter knows.
   */
  routed?: number;
  /** He checked in the galaxy map that the next system does not exist: `end` is the boxel's last. */
  endKnown?: boolean;
  /** The system to search for in the galaxy map to find out whether the boxel goes on; null once known. */
  probe?: string | null;
  /** Bodies he scanned across its flown systems, and the FSS totals of those systems when known. */
  bodiesScanned: number;
  bodiesTotal: number | null;
  /** Notable bodies found across its flown systems. */
  notable: number;
  /** The commander is in this boxel now. */
  current: boolean;
  /** The boxel run (start / finish key): its next system is copied after every jump. */
  run?: boolean;
  /** The systems there are to fly, -0..end: the numbers of catalogue stars are not among them. */
  total: number;
  /** How many of -0..end belong to catalogue stars: no system is called by these numbers, so nothing is left to fly. */
  catalogue?: number;
  /**
   * The next in line, as the boxel run copies it: the first neither flown nor skipped after where he is, then the
   * system after the end while the end is not checked, then from -0; null when nothing is left.
   */
  next: string | null;
  /**
   * Flown in the shortest order (shared/boxelOrder.ts) rather than by number: `order` is what is left, each with the
   * light years from the one before (null: no position known, flown last, by number) and whether its position is a
   * predicted one. Only the table's boxels carry it (BoxelTableDTO.boxels).
   */
  shortest?: boolean;
  order?: { n: number; ly: number | null; predicted?: boolean }[];
  /** How many of `order` have a position (they come first); their light years, and the same systems by number. */
  placed?: number;
  /**
   * How many of the placed ones have a predicted position (shared/stellarPlacement.ts: worked out from the system's
   * address, not seen), the share of such predictions that are exact, as measured, and how many real positions the
   * boxel's kind was read from (0: guessed from how crowded the boxel is, which is what lowers the share).
   */
  predicted?: number;
  predictedExact?: number;
  predictedChecked?: number;
  /**
   * With no real position of its own, how many other boxels of its sector (flown or plotted) the kind was taken from
   * (server/boxelPositions.ts; absent: not taken that way).
   */
  predictedNeighbours?: number;
  orderLy?: number;
  numericLy?: number;
}

/**
 * Nothing left to fly up to its end (the side menu's Fully explored). `next` is not the test: while the end is not
 * checked it names the system after it (the probe), as the boxel run copies it.
 */
export const boxelDone = (b: Pick<SavedBoxelDTO, "flown" | "skipped" | "total">): boolean =>
  b.flown + b.skipped.length >= b.total;

/** A notable body kind there and how many (null: the galaxy index says "at least one"). */
export interface BoxelNotableDTO {
  kind: NotableKind;
  n: number | null;
}

/**
 * One row of the Boxels screen (owner, 2026-10-05: "like My discoveries", every ticked boxel in one
 * table): a system of one saved boxel.
 *
 * Flown systems are read from the journals; the others from the galaxy index, which keeps every star
 * class (no luminosity) but only the bodies that matter for biology — so it has no Class I–V and no
 * Helium gas giants, and green / Helium gas giants come only from the journals (or a look-up).
 */
export interface BoxelTableRowDTO {
  boxelId: string;
  /** `AB-C d1` */
  boxel: string;
  sector: string;
  n: number;
  name: string;
  flown: boolean;
  /** Marked skipped in the saved boxel (not flown, counted as done). */
  skipped: boolean;
  /** When he last arrived there (journals). */
  visitedAt: string | null;
  /** Its address: from the journals when flown, else Spansh's id64 from a look-up; null when unknown. */
  systemAddress: number | null;
  /**
   * Where the facts come from: your journals, the galaxy index, a Spansh look-up, a route you plotted
   * (its main star class only), or nothing yet.
   */
  from: "journal" | "index" | "lookup" | "route" | null;
  /** Not flown, but a route he plotted passes through it (or he targeted it in the galaxy map). */
  onRoute?: boolean;
  /**
   * Nothing recorded about it, but a higher system of the boxel is known: systems are numbered from 0
   * without gaps for mass codes a-g (h boxels have gaps), so it exists — nobody has recorded it yet.
   */
  gap?: boolean;
  /**
   * Its number is a catalogue star's (data/boxel/boxel-catalogue.bin: a real star, HIP / HR / Gliese ..., named by
   * its catalogue): no system carries this boxel name in the game, and the dice odds do not apply to it. Found on
   * the owner's test flight 2026-12-02: 10 of 38 "unlogged" numbers were these, 10/10 in the table.
   */
  catalogue?: boolean;
  /** The boxel was looked up on Spansh and this system is not there: undiscovered, as far as anyone uploaded. */
  notOnSpansh?: boolean;
  /**
   * Who the look-up asked (from "lookup", and with notOnSpansh): EDEXO-API or EDSM; absent = Spansh (owner
   * 2026-12-10: "Lookups should show EDEXO-API").
   */
  lookupFrom?: "edexo-api" | "edsm";
  /** "K5 V" from a scan, "K" from the index or the jump. */
  mainStar: string | null;
  /** On EDAstro's list of planetary nebulae (owner 2026-12-11): the nebula's own name, "" when it has none. */
  nebula?: string;
  /**
   * No main star recorded anywhere: the one its address predicts. Never part of `starClasses`: the Star type filter
   * asks it on its own (client/boxelFilter.ts), so a recorded class is never confused with a predicted one.
   */
  predictedStar?: PredictedStarDTO;
  otherStars: string[];
  /** STAR_CLASSES keys of every star, main first (the Star type filter). */
  starClasses: string[];
  /** Flown: bodies scanned of the FSS count; index: its body count (scanned null). */
  bodies: { scanned: number | null; total: number | null } | null;
  notables: BoxelNotableDTO[];
  /** BODY_TRAITS keys present (the Body type filter). */
  bodyTypes: string[];
  /** Biology signals (null: not counted), whether any were seen, and the species logged there. */
  bio: { signals: number | null; seen: boolean; species: string[] } | null;
  /**
   * Not flown and no biology recorded: how often a system like it holds biology (`holds`), with the mass code's
   * average, moved by the boxel's own systems and by how young it is.
   */
  bioOdds?: {
    chance: number;
    path?: "A" | "young" | "old";
    third?: "light" | "middle" | "heavy";
    average: number;
    /** Sharpened by the boxel's systems he scanned whole (shared/bioByAgePath.ts sharpenBioByBoxel). */
    boxel?: { systems: number; change: number };
    /** Moved by how young the system is (shared/systemAgeClass.ts bioOddsByAge). */
    age?: SystemAgeClass;
  };
  /**
   * Not flown and no bodies or no biology known: what systems with such a main star, metallicity and dice hold
   * (shared/systemHolds.ts).
   */
  holds?: SystemHolds;
  /**
   * Not flown and no bodies known: what systems with its dice hold (shared/planetOdds.ts; owner 2026-12-01: "build
   * the odds hints"), with the mass code's average.
   */
  planetOdds?: PlanetOdds;
  /**
   * Not flown and no bodies known, in a boxel whose gas giants read 29.5 % helium or more (his scans there, else
   * EDAstro's): how often such a system has a helium-rich gas giant (shared/heliumRich.ts; owner 2026-12-01).
   */
  heliumRich?: HeliumRichDTO;
  /**
   * The system's dice (shared/systemDice.ts; owner 2026-12-01: "Birth mass / age columns"): its arrival star's birth
   * mass and how its age is made, from its address; the Boxels table's optional columns.
   */
  dice?: SystemDiceDTO;
  /**
   * Light years from where he is (owner 2026-11-30: a "distance from you" column), to a tenth: from the system's seen
   * position (a route he plotted, his journals, a Spansh look-up, a catalogue star) or, with `lyPredicted`, the one its
   * address predicts (shared/stellarPlacement.ts). Absent when neither is known, or where he is is not.
   */
  ly?: number;
  lyPredicted?: true;
}

export interface BoxelTableDTO {
  /** The ticked boxels, in the side menu's order. */
  boxels: SavedBoxelDTO[];
  rows: BoxelTableRowDTO[];
  /** The species recorded most often across the ticked boxels. */
  common: { name: string; systems: number }[];
  noIndex: boolean;
  /** The ticked boxels looked up (EDEXO-API, Spansh or EDSM: `source`, absent = Spansh): when, and whether every page was read. */
  lookups: { boxelId: string; fetchedAt: string; complete: boolean; systems: number; highest: number; source?: "edexo-api" | "edsm" }[];
  /** The star predictions checked against his scans, for the ticked boxels where any could be. */
  starChecks?: BoxelStarCheckDTO[];
  bodyChecks?: BoxelBodyCheckDTO[];
}

/**
 * A boxel the commander flew through (owner, 2026-10-05, "Previous systems in your paths"): every one
 * the journals know, with what made it promising, notable ones first, and a Keep to save it.
 */
export interface PreviousBoxelDTO {
  prefix: string;
  boxel: string;
  sector: string;
  /** Systems of it he has flown, and the highest number among them. */
  flown: number;
  highest: number;
  /** When he was last in it. */
  lastVisit: string | null;
  /** The system he was last in there: Keep saves the boxel from it. */
  lastSystem: string;
  notables: BoxelNotableDTO[];
  bioSignals: number;
  species: string[];
  /** Star classes worth a return (STAR_CLASSES keys): O, B, Wolf-Rayet, carbon, neutron, black hole, Herbig, giants. */
  rareStars: string[];
  /** How promising, for the order: notables, rare stars and species. */
  score: number;
  /** Already one of his saved boxels. */
  saved: boolean;
}

/** A boxel look-up in progress, or the last one's outcome (server/boxelLookup.ts). */
export interface BoxelLookupStatus {
  prefix: string;
  boxel: string;
  running: boolean;
  pages: number;
  systems: number;
  note: string | null;
  /** Who is being asked now: EDEXO-API while it is online, else Spansh (owner 2026-12-10). Absent: Spansh. */
  asking?: "edexo-api" | "spansh";
}
