/**
 * The galaxy body scan's query and its cheap gates: the time budget, planet-class and atmosphere masks, the loose
 * first gate per species set, and the dump's planet classes and atmospheres (split out of galaxyBodyScan.ts, 1.4.4 §4:
 * moves only).
 */
import { type BioBodyCursor } from "./bioBodies.js";
import { speciesMatchesExcludingTempPressure, NUMERIC_GATE_TOLERANCE } from "./matchSpecies.js";
import { journalPlanetClass } from "../shared/spanshPlanetClass.js";
import { gameTemperatureCeilingK, LOW_GRAVITY_CO2_CEILING_G } from "../shared/gameLimits.js";
import { EARTH_G_MS2 } from "../shared/journalPhysics.js";
import type { GalaxyBodyScanQueryDTO, PlanetScan, SpeciesEntry } from "../shared/types.js";

export interface GalaxyBodyScanQuery extends GalaxyBodyScanQueryDTO {
  /** Measure distance from here; without it the rows are ordered by how many bodies matched. */
  from?: { x: number; y: number; z: number } | null;
  /** How many systems to return. */
  limit?: number;
}

/**
 * How long one request may walk before it stops and says how far it got.
 *
 * A **time** budget rather than a cap on matches, and the difference matters. The first version
 * stopped after 400,000 matching bodies, which is reachable — Tussock across Inner Orion Spur hits
 * it having seen 1.4 M of the region's 3.2 M bodies. Stopping there truncates in **encounter
 * order**, so a list headed "nearest first" was drawn from an arbitrary prefix of the region:
 * confidently wrong, and invisible, because the rows it did show were all real.
 *
 * Storage is bounded by pruning instead (see the walk), so the only thing left worth bounding is
 * the wait. When this bites, {@link GalaxyBodyScanDTO.systemsSearched} against
 * {@link GalaxyBodyScanDTO.systemsInRegion} says exactly how much of the region the answer covers,
 * and the panel reports the fraction rather than implying the whole.
 */
export const TIME_BUDGET_MS = 20_000;

/**
 * Whether a planet class can ever suit one of the wanted species, decided once per class.
 *
 * The matcher's planet-class verdict is a pure function of the class string and the species — the
 * codex list, or `observedOnPlanetClass` overruling it — so it can be asked in advance and reused
 * across millions of bodies. The probe calls the matcher's own
 * {@link speciesMatchesExcludingTempPressure} rather than reimplementing the rule, and reads only
 * whether a `PlanetClass` failure came back; every other gate failing on a bare scan is expected
 * and ignored.
 *
 * This is what makes a whole-genus search bearable. Brain Trees allow two of the six classes the
 * file holds, Stratum two, Tussock three — and a class the genus cannot use is a body the full
 * matcher never has to see.
 */
export function planetClassMask(entries: readonly SpeciesEntry[], classes: readonly string[]): Set<string> {
  const allow = new Set<string>();
  for (const cls of classes) {
    if (!cls) {
      // A body the dump never classified cannot be judged here; let the matcher have it.
      allow.add(cls);
      continue;
    }
    const scan = {
      BodyName: "probe",
      BodyID: 0,
      StarSystem: "probe",
      SystemAddress: 0,
      PlanetClass: planetClassFromDump(cls),
    } as PlanetScan;
    for (const entry of entries) {
      const r = speciesMatchesExcludingTempPressure(entry, scan, null);
      if (r.ok || !r.reasons.some((f) => f.field === "PlanetClass")) {
        allow.add(cls);
        break;
      }
    }
  }
  return allow;
}

/**
 * The same trick for atmospheres, and it only works for some species.
 *
 * Where the codex names actual atmospheres, the verdict is a pure function of the atmosphere string
 * and the mask is exact. Where it means "any thin atmosphere", the gate consults the body's
 * *pressure* instead, and no amount of asking about the string can answer it — so those species are
 * left out of the mask entirely and contribute "allow everything", which is the safe direction.
 *
 * `atmospherePressureCategory` is the flag that tells the two apart, and it is exactly the case
 * that pays: Brain Trees want vacuum and nothing else, so this takes them from 3.2 M bodies to the
 * 428 airless ones in the largest region.
 */
export function atmosphereMask(
  entries: readonly SpeciesEntry[],
  atmospheres: readonly string[],
): Set<string> | null {
  const maskable = entries.filter((e) => !e.criteria.atmospherePressureCategory);
  if (maskable.length !== entries.length) return null;
  const allow = new Set<string>();
  for (const atmo of atmospheres) {
    const scan = {
      BodyName: "probe",
      BodyID: 0,
      StarSystem: "probe",
      SystemAddress: 0,
      PlanetClass: "Rocky body",
      AtmosphereType: atmosphereTypeFromDump(atmo),
      Atmosphere: atmo || undefined,
    } as PlanetScan;
    for (const entry of maskable) {
      const r = speciesMatchesExcludingTempPressure(entry, scan, null);
      if (r.ok || !r.reasons.some((f) => f.field === "AtmosphereType")) {
        allow.add(atmo);
        break;
      }
    }
  }
  return allow;
}

/** Bands a body must be inside for the species to have any chance, read straight off the criteria. */
interface CheapGate {
  needLandable: boolean;
  tMin: number;
  tMax: number;
  gMin: number;
  gMax: number;
  pMin: number;
  pMax: number;
}

const WIDE: CheapGate = {
  needLandable: false,
  tMin: -Infinity,
  tMax: Infinity,
  gMin: -Infinity,
  gMax: Infinity,
  pMin: -Infinity,
  pMax: Infinity,
};

/** A body the matcher lifts the 195 K ceiling for: the gate takes the widest ceiling any body could get. */
const LIFTED_CEILING_BODY = { SurfaceGravity: (LOW_GRAVITY_CO2_CEILING_G / 2) * EARTH_G_MS2, AtmosphereType: "CarbonDioxide" };

/** Widen an edge outwards by the matcher's own tolerance, so this gate can never be the stricter one. */
const loosenLow = (v: number | undefined): number =>
  v === undefined ? -Infinity : v - Math.abs(v) * NUMERIC_GATE_TOLERANCE;
const loosenHigh = (v: number | undefined): number =>
  v === undefined ? Infinity : v + Math.abs(v) * NUMERIC_GATE_TOLERANCE;

/**
 * The union of what the wanted species will accept.
 *
 * Union rather than intersection: several species are an "or", and a body only has to suit one of
 * them. `needLandable` is the one conjunction — it survives only if *every* wanted species demands
 * it, because a single species that does not would make the body worth showing.
 */
export function cheapGateFor(entries: readonly SpeciesEntry[]): CheapGate {
  if (entries.length === 0) return WIDE;
  const g: CheapGate = {
    needLandable: true,
    tMin: Infinity,
    tMax: -Infinity,
    gMin: Infinity,
    gMax: -Infinity,
    pMin: Infinity,
    pMax: -Infinity,
  };
  for (const e of entries) {
    const c = e.criteria;
    if (c.landable !== true) g.needLandable = false;
    g.tMin = Math.min(g.tMin, loosenLow(c.surfaceTemperatureK?.min));
    // The widest ceiling the matcher may apply to it: a 195 K cap is lifted to 200 K on thin CO2 under 0.047 g (review R26).
    g.tMax = Math.max(g.tMax, loosenHigh(gameTemperatureCeilingK(c.surfaceTemperatureK?.max, LIFTED_CEILING_BODY)));
    g.gMin = Math.min(g.gMin, loosenLow(c.surfaceGravity?.min));
    g.gMax = Math.max(g.gMax, loosenHigh(c.surfaceGravity?.max));
    g.pMin = Math.min(g.pMin, loosenLow(c.surfacePressure?.min));
    g.pMax = Math.max(g.pMax, loosenHigh(c.surfacePressure?.max));
  }
  return g;
}

/**
 * Does this body clear the cheap gate?
 *
 * A zero is "the dump did not record it", not a measurement of zero, so an absent figure never
 * fails a band — the full matcher is the right place to decide what a missing value means, and it
 * already has an answer for it.
 */
export function passesCheapGate(b: BioBodyCursor, g: CheapGate): boolean {
  if (g.needLandable && !b.landable) return false;
  const t = b.temperatureK;
  if (t > 0 && (t < g.tMin || t > g.tMax)) return false;
  const gr = b.gravityG;
  if (gr > 0 && (gr < g.gMin || gr > g.gMax)) return false;
  const p = b.pressureAtm;
  if (p > 0 && (p < g.pMin || p > g.pMax)) return false;
  return true;
}

/**
 * The dump does not spell a planet class the way the journal does, and the difference is not cosmetic.
 *
 * Spansh writes `High metal content world` and `Rocky Ice world`; the journal — and therefore every
 * `planetClassAnyOf` in the species data — writes `High metal content body` and `Rocky ice body`.
 * The comparison in the matcher is an exact string match, so handing the dump's spelling straight
 * across means the codex list never matches and the row survives only if
 * `observedOnPlanetClass` happens to overrule it.
 *
 * That is **806,020 bodies in Inner Orion Spur alone — 25 % of the region** — arriving under a name
 * the species data does not use. Well-observed species were rescued by the corpus and looked fine,
 * which is exactly why this was invisible: Stratum tectonicas came back with High metal content
 * worlds throughout, through the escape hatch rather than through the gate.
 *
 * `Icy body` and `Rocky body` are spelled the same on both sides. `Metal-rich body` was once listed
 * here as one of them; it is not — the journal writes `Metal rich body` — and neither are Spansh's
 * gas giants. All of them now go through one shared table.
 */
export function planetClassFromDump(subType: string): string | undefined {
  // One table for every Spansh/EDSM path — see `shared/spanshPlanetClass.ts`, which also corrects
  // `Metal-rich body`: the journal writes it without the hyphen.
  return journalPlanetClass(subType);
}

/**
 * The same problem, much smaller, for atmospheres.
 *
 * The journal splits what Spansh joins: `AtmosphereType` is the composition alone (`SulphurDioxide`)
 * and `Atmosphere` carries the prose (`hot thin sulphur dioxide atmosphere`). The dump writes one
 * string for both, and `normalizeScanAtmosphereForMatch` already strips a leading `Thin` or `Thick`
 * — but not `Hot`, so `Hot thin Sulphur dioxide` keys as itself and matches no species.
 *
 * 46 bodies in Inner Orion Spur, against 806,020 for the planet class. Fixed because it is one
 * regex and the alternative is a silent miss, not because it is common.
 */
export function atmosphereTypeFromDump(atmosphere: string): string | undefined {
  if (!atmosphere) return undefined;
  const t = atmosphere.replace(/^\s*(hot|cold|warm)\s+/i, "").trim();
  return t || undefined;
}

/**
 * Does this body have an atmosphere, as the dump spells it?
 *
 * The gravity curve was measured on atmosphere-bearing bodies only, and the airless population it
 * was measured beside carries biology at 0 in 8,239 — so applying the curve's numbers to an airless
 * row would answer a question they were never measured on.
 */
export function dumpBodyHasAtmosphere(atmosphere: string): boolean {
  const a = atmosphere.trim();
  return a !== "" && !/^no atmosphere$/i.test(a);
}
