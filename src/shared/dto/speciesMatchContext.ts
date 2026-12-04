/**
 * What the matcher knows of a body beside its scan (split out of shared/dto/species.ts, docs/plan-1.4.5.md §3): the
 * host star, the system's stars, the signals, the region and the rest the gates read.
 */

/** Resolved host star MK fields for feeder vs journal comparisons (from parent `Scan`). */
export interface JournalHostStarObservation {
  starTypeRaw: string | null;
  /** Primary coarse slot (Harvard ladder + specials), e.g. `G`, `TTS`. */
  spectralLetter: string | null;
  subclass: number | null;
  luminosity: string | null;
}

/** Optional live context for species matching (star, orbit, FSS signals). Omitted fields = gate skipped. */
export interface SpeciesMatchContext {
  /** Host star `Scan.StarType` after resolving `Parents` (e.g. moons → planet → star). Fragment match only. */
  parentStarType?: string;
  /** Parent star `Subclass` when merged (`Scan`). */
  parentStarSubclass?: number;
  /** Parent star `Luminosity` / Yerkes label when merged. */
  parentStarLuminosity?: string;
  /** Orbit distance from host star: `SemiMajorAxis` (m) / c in LS (not cumulative for nested moons). */
  orbitDistanceFromParentStarLs?: number;
  /** The body orbits a star (or a barycentre of stars), not a planet — from its `Parents`. */
  orbitsAStar?: boolean;
  /** Kind of the journal `Parents[0]` entry: Star, Planet or Null (a barycentre). */
  parentKind?: "Star" | "Planet" | "Null";
  /** The body's `DistanceFromArrivalLS`: how far it is from the system's arrival (main) star. */
  distanceFromArrivalLs?: number;
  /** The body's system (id64), for species known from one system only. */
  systemAddress?: number;
  /**
   * Host-star class keys for this body — one star, both stars of a pair, or every star in the
   * system when the body orbits a barycentre that names none.
   *
   * `parentStarType` above is the single best host and stays what the codex fragment and colour
   * tables read. This is the *set*, and it exists because a body orbiting a star pair has no single
   * host: choosing one of the pair is how the corpus came to record an M-dwarf host for Electricae
   * pluma on a body whose system primary is a neutron star.
   */
  hostStarClasses?: string[];
  /**
   * The same set before the brightest-star override: the star (or stars) the body orbits. Read by host gates judged
   * on the orbit (`judgedOn: "orbit"`, Crystalline Shards).
   */
  orbitalHostStarClasses?: string[];
  /**
   * Journal star types of every star that could colour this body (the stars behind {@link hostStarClasses}, before
   * the brightest-star override), as the journal writes them — "A" and "AeBe" kept apart. Read by the Stratum
   * colour rule in matchSpecies (owner, 2026-10-16).
   */
  colourCandidateStarTypes?: string[];
  /**
   * Host-class key of the system's **main** star — the arrival star — which is not always the body's
   * host. Some species follow it rather than the star the body orbits: Stratum araneamus is under an
   * A, neutron, B or black-hole main star on 98.9 % of its codex sightings while a third of its bodies
   * orbit a brown dwarf. Read by host-star gates measured on the main star.
   */
  systemMainStarClass?: string;
  /**
   * The main star as the journal writes it — `StarType` ("B", "AeBe") and `Luminosity` ("Vz",
   * "IIIab"). Read by the host-star gates that split on luminosity: the Anemone colours.
   */
  systemMainStarType?: string;
  systemMainStarLuminosity?: string;
  /**
   * The main star above is the arrival star itself (scanned, 0 ls from arrival), not the lowest-numbered star known
   * standing in for it (shared/mainStar.ts). A `firm` host-star gate holds only then (demotionPasses.ts).
   */
  systemMainStarIsArrival?: true;
  /** Every star in the system as the journal writes it, for gates with `anyStar` (the Anemone colours). */
  systemStars?: { type: string; luminosity?: string }[];
  /**
   * Journal star type of the star that sets star-coloured species' colours — the host, unless the
   * host is a brown dwarf in a planet slot, then the star that dwarf orbits (speciesMatchContext.ts
   * `colourStarTypeFor`). Colour only: gates keep reading {@link parentStarType}.
   */
  colourStarType?: string;
  /**
   * Every star lighting the body, brightest first (the first is {@link colourStarType}). When the
   * brightest star's class has no colour row for a species, the next one is tried; with none left the
   * colour is "(unknown)" — never a guessed class (owner, 2026-09-28).
   */
  colourStarTypes?: string[];
  /**
   * Starlight reaching the body, in the Sun's flux at 1 AU (Earth = 1): every scanned star's
   * luminosity over distance², the colour rule's stars and distances (speciesMatchContext.ts
   * `stellarIrradianceFor`). Read by the starlight gate (matchSpecies.ts `weighOutsideStarlight`).
   */
  stellarIrradiance?: number;
  /**
   * Journal `PlanetClass` of every other body the FSS has found in this system.
   *
   * The wire for the companion-body conditions: Amphora plant and the Brain Trees spawn on what else
   * the system holds, and this is the only thing in the matcher's inputs that can say.
   */
  systemBodyClasses?: string[];
  /**
   * Whether the system's body list is complete (`FSSAllBodiesFound`).
   *
   * Without it a missing companion body means "not found yet" rather than "not there", and gating on
   * that would demote a species precisely where the commander is still deciding whether to honk.
   */
  systemBodyListComplete?: boolean;
  /** Lowercased hints from scanner signal `Type` / `Type_Localised`. */
  signalHints?: string[];
  /**
   * The system's galactic position, from `FSDJump` / `CarrierJump` / `Location` `StarPos`.
   *
   * §28 recorded that `StarPos` "stays unconnected to the matcher — there is nothing to connect it
   * to". Phase 7 is the something: three genera are gated on position, and this is the wire.
   */
  systemCoords?: { x: number; y: number; z: number };
  /**
   * The named galactic region the body's system sits in, resolved from `systemCoords`.
   *
   * Carried here so a region rule can be written against it without every call site having to load
   * a 182 kB map. Nothing gates on it yet — the region×species table that would make it a gate has
   * not been built — but the owner's field reports keep landing on region questions ("Cactoida —
   * region check"), and a context that cannot answer where you are cannot answer those.
   */
  regionName?: string;
  regionIndex?: number;
  /** Surface pressure in atm after `journalPressureToAtm`; `null` / missing when not in scan. */
  surfacePressureAtm?: number | null;
}
