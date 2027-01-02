/**
 * The expedition planner's answers (plan 2.4, 2026-10-11): `/api/expedition/field`, `/plan`, `/boxel`,
 * built by `server/expeditionService.ts` over `server/expedition.ts`.
 */

/**
 * How far a known system has been explored: "open" = bodies still to be found (fewer known than the game counted, or a
 * hole in their numbers), "none" = no body on record, "whole" = every body the game counted is known, "unsure" = bodies
 * known and nobody reported how many there are.
 */
export type KnownSystemStateDTO = "open" | "none" | "unsure" | "whole";

/** What a boxel's gas giants read in helium, or should (shared/heliumFromStars.ts). */
export interface BoxelHeliumDTO {
  /** Share of their atmosphere, %. */
  pct: number;
  /** "scan" / "edastro": measured, by his own scans or EDAstro's; "star" / "ownStar": expected from its arrival stars. */
  from: "scan" | "edastro" | "star" | "ownStar";
  /** Systems measured, or stars read. */
  n: number;
  /** Expected only: eight in ten such boxels read within this much of `pct`. */
  margin?: number;
  /** How often a system there with a gas giant has a helium-rich one, where that is 4 % or more. */
  rich?: number;
}

export interface ExpeditionBoxelDTO {
  /** Stable id: `<code>:<cx,cy,cz>:<position>`. */
  key: string;
  code: string;
  /** "Phraa Blao AB-C d1", or null where the sector has no known name. */
  name: string | null;
  /** A hand-named sector also names systems in this sector cell: the generated name may be the other one's. */
  mixed: boolean;
  center: { x: number; y: number; z: number };
  cubeLy: number;
  distanceLy: number;
  /** The ship is inside it: listed whatever the radius (plan-1.4.5 §4g). */
  here?: true;
  region: string | null;
  /** Estimated systems in the boxel. */
  systems: number;
  /** It exists: `known` of its systems are known, and by the highest number among them it holds at least `systems`. */
  proven?: { systems: number; known: number };
  /** Share of known systems with biology, for its region and mass code. */
  pBio: number;
  /** Systems of the galaxy index (someone recorded biology) inside the boxel. */
  recorded: number;
  /** The commander's own visited systems inside the boxel. */
  visited: number;
  /** Systems somebody flew since 2025 and found without biology (Spansh), no longer counted as unflown. */
  barren?: number;
  /** Expected first-footfall credits in its unrecorded systems. */
  ev: number;
  /** Jumps to reach it plus one per system in it. */
  jumps: number;
  evPerJump: number;
  topGenera: { genus: string; share: number }[];
  /** Target-species mode: expected bodies of the species. */
  speciesBodies?: number;
  /**
   * Looking for bodies, stars or worth (plan 5.2): what its unflown systems should hold of it (systems with
   * one, or gas giants for the dense kind) and that per jump.
   */
  matches?: number;
  matchesPerJump?: number;
  /**
   * A whole-galaxy hunt's boxel looked up on Spansh (plan-1.4.0 §6.2): the systems it knows there and how many of
   * them already hold the target (absent when a look-up cannot tell). `matches` is after both.
   */
  spansh?: {
    known: number;
    found?: number;
    /** Of the known systems, the ones known whole. */
    whole?: number;
    fetchedAt: string;
    source?: "edexo-api" | "edsm";
  };
  /** A helium search: what the boxel reads. */
  helium?: BoxelHeliumDTO;
  /**
   * Where a Stars hunt's `matches` came from: "predictor" = the star predictor's own count of the boxel's unlogged
   * numbers (h boxels it covers, plan-1.4.5.md §4a3); absent = the region tables (the average of boxels like it).
   */
  countFrom?: "predictor";
  /** On a route (plan 5.2): the detour of going by it, its distance from the line, and how far along (0-1). */
  detourLy?: number;
  offLy?: number;
  along?: number;
}

/**
 * Target-species mode: the species' position rule (plan 2.6) — in words, the points it is measured from near
 * the field with the radius each one allows, and how many boxels met it.
 */
export interface ExpeditionRuleDTO {
  text: string;
  points: { name: string; x: number; y: number; z: number; radiusLy: number }[];
  /** More points than were sent (the nearest are kept). */
  truncated: boolean;
  boxelsChecked: number;
  boxelsPassing: number;
}

export interface ExpeditionFieldDTO {
  from: { x: number; y: number; z: number };
  radiusLy: number;
  jumpRangeLy: number;
  /** Boxels scored, before the limit. */
  scored: number;
  /** Mass codes left out because the radius holds too many of their boxels. */
  skipped: string[];
  /** A Stars hunt: boxels left out because they reach into the Bubble (shared/bubble.ts); absent when none. */
  bubbleOut?: number;
  /** A Stars hunt flown to the names of this share or more only (0..1); absent: the whole boxel. */
  visitShare?: number;
  species: string | null;
  /** What it looked for: "exobio", "body:elw", "star:Neutron Star", "value:20" (millions). */
  target?: string;
  /** A route's end and corridor, or null for a sphere. */
  to?: { x: number; y: number; z: number } | null;
  widthLy?: number | null;
  /** A whole-galaxy hunt (plan-1.4.0 §6.2) and the mass codes it listed; absent for a sphere or a route. */
  galaxy?: boolean;
  codes?: string[];
  /** A whole-galaxy hunt for bodies, stars or worth: the mass codes where it is commonest of all (the list may hold none of them). */
  commonestCodes?: string[];
  /** The search's name as it was read ("Gludge GG-"); `noSector`: it names no sector of the grid, so nothing is listed. */
  name?: string;
  noSector?: string;
  /** The name's sector: the search covered all of it, wherever the ship is. */
  sector?: string;
  /** "Not fully explored": finished boxels are left out (`finishedOut` of them). */
  open?: true;
  finishedOut?: number;
  /** Only boxels somebody knows a system of: `unknownOut` are left out. */
  known?: true;
  unknownOut?: number;
  /** Only boxels holding at least / at most so many systems, by the numbers known in them: `sizeOut` are left out. */
  systemsFrom?: number;
  systemsTo?: number;
  sizeOut?: number;
  /** EDEXO-API's word on which boxels are known: more of it is coming, or it cannot be asked and only what is on this PC counts. */
  knownAsk?: "asking" | "off";
  /** Boxels too far down the list to ask about: left out too. */
  knownLeft?: number;
  /**
   * A helium search: the least share asked for, what came first, how far out it had to look over the whole galaxy
   * (absent: all of it), and whether the full metallicity file was there (the shipped one knows a sixth of its boxels).
   */
  helium?: { min: number; first: "near" | "high"; withinLy?: number; full: boolean };
  /** A whole-galaxy hunt's Spansh look-ups of its nearest boxels: still to come, and finished since it was asked. */
  lookups?: { queued: number; done: number };
  /** The species' position rule, or null when it has none (or no species is picked). */
  rule: ExpeditionRuleDTO | null;
  boxels: ExpeditionBoxelDTO[];
  /** The tables behind it. */
  builtAt: string;
}

export interface ExpeditionPlanStopDTO {
  key: string;
  name: string | null;
  center: { x: number; y: number; z: number };
  /** Straight-line distance from the previous stop (the ship for the first). */
  legLy: number;
  legJumps: number;
  ev: number | null;
}

export interface ExpeditionPlanDTO {
  from: { x: number; y: number; z: number };
  jumpRangeLy: number;
  stops: ExpeditionPlanStopDTO[];
  totalLy: number;
  totalJumps: number;
}

/** A listed name's predicted main star: the Boxels cell's words, its hover, and its share of the hunt's target. */
export interface CandidateStarDTO {
  short: string;
  title: string;
  /** With a Stars target: how likely this star is one (0 to 1); the names are ordered by it. */
  share?: number;
}

export interface KnownSystemDetailDTO {
  name: string;
  state: KnownSystemStateDTO;
  /** Bodies known, and the game's count where it was reported. */
  bodies: number | null;
  of: number | null;
  /** He has been there. */
  yours?: true;
}

export interface ExpeditionCandidatesDTO {
  boxel: ExpeditionBoxelDTO;
  /**
   * Names nobody has logged below the boxel's highest known system number: they exist (a boxel is numbered 0 .. N-1),
   * nebulae and catalogue stars aside. At most 500, in number order; `candidatesCount` is the whole count.
   */
  candidates: string[];
  candidatesCount?: number;
  /** Past the highest known number, up to the tables' estimate of the boxel's size: they may not exist. At most 500. */
  maybe?: string[];
  maybeCount?: number;
  /** The highest system number known in the boxel (journals, galaxy index, Spansh / EDSM look-up), or null. */
  highestKnown?: number | null;
  /** The tables' estimate of how many systems the boxel holds. */
  estimate?: number;
  /** The predicted main star of each listed name, by system number (server/boxelStars.ts, the Boxels table's own). */
  stars?: Record<string, CandidateStarDTO>;
  /** How many of the boxel's numbers are nebulae (left out of both parts). */
  nebulae?: number;
  /** How many belong to catalogue stars, which carry their catalogue names in the game (left out of both parts). */
  catalogueStars?: number;
  /**
   * With a Stars target: how many of it the star predictor expects among the unlogged names, below the highest known
   * number (`sure`) and past it (`maybe`), the sum of each name's share. The boxel's hunt count is the average of boxels
   * like it; this is its own systems' stars.
   */
  predicted?: { sure: number; maybe: number };
  /**
   * The systems a look-up or his own scans know, with how far they are explored: open ones first, then the uncounted, the
   * ones without a body, the whole ones; at most 500, `knownStates` counts them all.
   */
  known?: KnownSystemDetailDTO[];
  knownStates?: Record<KnownSystemStateDTO, number>;
  /** Systems in the boxel the journals, the galaxy index, a look-up or EDEXO-API already know. */
  knownSystems: number;
  /** Of them, the ones only EDEXO-API's count tells of: which they are a look-up says, until then they are among `candidates`. */
  knownUnnamed?: number;
  /** Where the boxel's Spansh look-up stands (named boxels only); its known systems are left out of `candidates`. */
  lookup?: { state: "done" | "queued" | "running" | "none"; fetchedAt?: string; source?: "edexo-api" | "edsm" };
}

/**
 * "Known bodies, first footfall open" (plan-galaxy-search-11122026, 2026-12-13): bodies somebody scanned that nobody
 * has walked on, from EDEXO-API's galaxy search, valued by the app's own species predictor
 * (`/api/expedition/known-bodies`, built by `server/galaxySearchKnownBodies.ts`).
 */
export interface KnownBodyDTO {
  bodyId: number;
  /** The body's whole name ("Sol 4 a"). */
  name: string;
  /** "open": the newest Scan with the flag said nobody had walked on it; "unknown": no Scan ever carried the flag. */
  footfall: "open" | "unknown";
  /** When the flag was last reported (ISO): "walked on: no, as of ...". Null for "unknown". */
  footfallAt: string | null;
  bioSignals: number | null;
  type: string | null;
  distLs: number | null;
  /** Expected organic credits at list price (×1): Σ chance × price over the predicted species. */
  baseCr: number;
  /** What it is ranked by: ×5 when open; for "unknown" ×(1 + 4 × the measured share still open), see `unknownShare`. */
  valueCr: number;
  /** The likeliest species (up to three). */
  species: { name: string; chancePct: number | null; cr: number | null }[];
  /** The genera of every species the predictor shows on it (not only the three above): the drawer's Genus filter. */
  genera?: string[];
  /** Other commanders logged species here (EDEXO-API's codex entries / organic scans): somebody may have walked on it since. */
  loggedByOthers?: true;
}

export interface KnownSystemDTO {
  id64: string;
  name: string;
  x: number;
  y: number;
  z: number;
  distanceLy: number;
  /** Jumps to reach it at the ship's jump range (one at least). */
  jumps: number;
  /** Σ its bodies' valueCr, and that per jump. */
  valueCr: number;
  valuePerJump: number;
  bodies: KnownBodyDTO[];
}

export interface KnownBodiesDTO {
  /** Who answered: always EDEXO-API (Spansh has no footfall flags). */
  source: "edexo-api";
  /** Which of its stores, and how fresh its galaxy file is (its `asOf`). */
  store: string | null;
  asOf: string | null;
  from: { x: number; y: number; z: number };
  radiusLy: number;
  jumpRangeLy: number;
  unknown: "include" | "exclude";
  /** The share of "unknown" bodies taken as still open in their ranking (measured, see the server module). */
  unknownShare: number;
  /** Bodies the service sent, and whether it had more than were asked for (the nearest are kept). */
  bodiesAsked: number;
  more: boolean;
  /** Systems of the answer it knew no bodies of when asked again (left out). */
  missing: number;
  /**
   * Bodies the service called open or unknown that his journals show walked on (his own walk, or his later scan
   * saying so): left out. Absent or 0: none.
   */
  walkedByYou?: number;
  /**
   * Set when the wider search did not answer (an error or the service's 20 s): the answer is the smaller sphere's,
   * this far out (review 2026-12-15 L2). Absent: the whole radius was searched.
   */
  narrowedToLy?: number;
  systems: KnownSystemDTO[];
}

/** `/api/expedition/known-bodies/status`: whether the mode is offered, and why not. */
export interface KnownBodiesStatusDTO {
  offered: boolean;
  why: string | null;
}
