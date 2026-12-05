/**
 * The expedition planner's scoring (plan 2.3, 2026-10-11): what an unvisited boxel is worth in first
 * footfalls, from the ship's position. Pure functions over the shipped tables; the API (2.4) wires the
 * bio index, the price list and the ship.
 *
 * **The unit is the boxel.** An unvisited system is a procedural name and nothing else, and the name says
 * its mass code and boxel; everything predictable about it is a property of the boxel: how many systems it
 * holds and how often one carries biology, which genera, worth how much (`data/boxel/boxel-ev.json`, per
 * region x mass code, docs/perf/boxel_ev.py), and where it is (the species' position rules).
 *
 * ```
 * EV(boxel) = ((systems - max(yours, barren)) x P(bio) - recorded bio systems) x bio bodies per bio system
 *             x value per bio body x 5 (first footfall)
 * value per bio body = sum_g (DSS'd bio bodies carrying g / DSS'd bio bodies) x value_g
 * ```
 * `value_g` is the genus's mean species value weighted by how often each species is logged (EDAstro's codex
 * counts, `boxelBioRates`). Recorded systems are the ones in the bio index inside the boxel: someone has
 * been, so the bonus is gone; yours are the commander's own visited systems there, biology or not; barren are the
 * systems somebody flew since 2025 and found without biology (`boxelBarren.ts`; the larger of the two, since his own
 * uploads are among Spansh's). Cells with too few known systems fall back to the mass code over all regions.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { SECTOR_ORIGIN } from "../shared/sectorName.js";
import { boxelNameAt, boxelsPerAxis, boxelCubeLy, MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";
import { evaluateSpatialGate, gateForSpeciesId, type SpatialCatalogue } from "../shared/spatialGates.js";

export interface EvCell {
  systems: number;
  known: number;
  bio: number;
  /**
   * The same two counts over systems Spansh last updated since the table's `recentFrom` (2.8): signals reach
   * the dump only where somebody uploaded them, which became common after Odyssey, so `bio / known` reads
   * P(bio) several times too low — 5 % where his own d boxels in the Inner Scutum-Centaurus Arm held 36 %.
   */
  knownRecent?: number;
  bioRecent?: number;
  bioBodies: number;
  signals: number;
  dss: number;
  genera: number[];
  boxels?: number;
  sysPerBoxel?: number | null;
  boxelsEstimated?: number;
}

export interface EvTable {
  builtAt: string;
  genera: string[];
  byMass: Record<string, EvCell>;
  cells: Record<string, EvCell>;
}

export interface SectorNames {
  byCell: Map<string, { name: string; mixed: boolean }>;
}

type Xyz = { x: number; y: number; z: number };

export interface ExpeditionBoxel {
  code: MassCode;
  /** Sector cell on the 1,280 ly grid. */
  cell: [number, number, number];
  /** Boxel inside the sector: bx + 128 by + 16384 bz, as the procedural name encodes it. */
  position: number;
  /** "Phraa Blao AB-C d1", or null where the sector cell has no known name. */
  name: string | null;
  /** The cell is shared with a hand-named sector: the generated name may belong to that one instead. */
  mixed: boolean;
  center: Xyz;
  cubeLy: number;
  distanceLy: number;
  /**
   * The ship is inside it: kept whatever the radius (owner 2026-12-05, plan-1.4.5 §4g: "Detect only in current sector
   * even if distance is more than 500ly"; an h boxel is a whole 1,280 ly sector, its centre up to ~1,100 ly off).
   */
  here?: boolean;
}

/** A region cell needs this many recently updated known systems before its own rates are used over the mass code's. */
export const MIN_KNOWN = 1000;
/** And this many boxels with a size estimate before its systems-per-boxel is. */
export const MIN_BOXELS_ESTIMATED = 20;
export const FIRST_FOOTFALL_FACTOR = 5;

let evCache: { root: string; table: EvTable } | null = null;
let namesCache: { root: string; names: SectorNames } | null = null;

export function loadEvTable(root: string): EvTable {
  if (evCache?.root === root) return evCache.table;
  const table = JSON.parse(readFileSync(path.join(root, "data", "boxel", "boxel-ev.json"), "utf8")) as EvTable;
  evCache = { root, table };
  return table;
}

export function loadSectorNames(root: string): SectorNames {
  if (namesCache?.root === root) return namesCache.names;
  const doc = JSON.parse(readFileSync(path.join(root, "data", "boxel", "sector-names.json"), "utf8")) as {
    cells: [number, number, number, string, number][];
  };
  const names: SectorNames = { byCell: new Map(doc.cells.map(([x, y, z, name, mixed]) => [`${x},${y},${z}`, { name, mixed: mixed === 1 }])) };
  namesCache = { root, names };
  return names;
}

/** Roughly how many boxels of a code lie within a radius: the guard before enumerating them. */
export function boxelCountWithin(code: MassCode, radiusLy: number): number {
  const s = boxelCubeLy(code);
  return Math.ceil(((4 / 3) * Math.PI * radiusLy ** 3) / s ** 3);
}

/**
 * Every boxel of the given mass codes whose centre lies within `radiusLy` of `center`, nearest first. A
 * code that would give more than `maxPerCode` boxels is skipped and named in `skipped` (a-boxels are 10 ly
 * cubes: 500 ly holds half a million).
 */
export function boxelsWithin(
  center: Xyz,
  radiusLy: number,
  codes: readonly MassCode[],
  names: SectorNames | null,
  maxPerCode = 40_000,
): { boxels: ExpeditionBoxel[]; skipped: MassCode[] } {
  const out: ExpeditionBoxel[] = [];
  const skipped: MassCode[] = [];
  const o = SECTOR_ORIGIN;
  for (const code of codes) {
    if (boxelCountWithin(code, radiusLy) > maxPerCode) {
      skipped.push(code);
      continue;
    }
    const size = boxelCubeLy(code);
    const per = boxelsPerAxis(code);
    const lo = (v: number, oo: number) => Math.floor((v - radiusLy - oo) / size);
    const hi = (v: number, oo: number) => Math.floor((v + radiusLy - oo) / size);
    // The boxel the ship is in, kept even where its centre is past the radius (an h boxel at 500 ly: §4g).
    const hx = Math.floor((center.x - o.x) / size);
    const hy = Math.floor((center.y - o.y) / size);
    const hz = Math.floor((center.z - o.z) / size);
    for (let gx = lo(center.x, o.x); gx <= hi(center.x, o.x); gx++)
      for (let gy = lo(center.y, o.y); gy <= hi(center.y, o.y); gy++)
        for (let gz = lo(center.z, o.z); gz <= hi(center.z, o.z); gz++) {
          const c = { x: o.x + (gx + 0.5) * size, y: o.y + (gy + 0.5) * size, z: o.z + (gz + 0.5) * size };
          const d = Math.hypot(c.x - center.x, c.y - center.y, c.z - center.z);
          const here = gx === hx && gy === hy && gz === hz;
          if (d > radiusLy && !here) continue;
          const cell: [number, number, number] = [Math.floor(gx / per), Math.floor(gy / per), Math.floor(gz / per)];
          const bx = gx - cell[0] * per;
          const by = gy - cell[1] * per;
          const bz = gz - cell[2] * per;
          const position = bx + 128 * by + 16384 * bz;
          const sector = names?.byCell.get(cell.join(",")) ?? null;
          out.push({
            code,
            cell,
            position,
            name: sector ? `${sector.name} ${boxelNameAt(code, position)}` : null,
            mixed: sector?.mixed ?? false,
            center: c,
            cubeLy: size,
            distanceLy: d,
            ...(here ? { here: true } : {}),
          });
        }
  }
  out.sort((a, b) => a.distanceLy - b.distanceLy);
  return { boxels: out, skipped };
}

/**
 * The mass codes a whole-galaxy hunt lists (owner 2026-11-15, plan-1.4.0 §6.2: "entire galaxy search"): one h boxel
 * per named sector (11,662) and eight g (93,296). f would be 746,368, too many to score on the app's own thread, and
 * the rarest stars sit in the big boxels anyway (h: black holes 44 %, Wolf-Rayet 26 %; shared/boxelAdvice.ts).
 */
export const GALAXY_CODES: readonly MassCode[] = ["g", "h"];

/** Every boxel of the codes in every named sector of the galaxy (data/boxel/sector-names.json), with its distance from `from`. */
export function boxelsInGalaxy(codes: readonly MassCode[], names: SectorNames, from: Xyz): ExpeditionBoxel[] {
  const out: ExpeditionBoxel[] = [];
  const o = SECTOR_ORIGIN;
  for (const code of codes) {
    const size = boxelCubeLy(code);
    const per = boxelsPerAxis(code);
    for (const [k, sector] of names.byCell) {
      const cell = k.split(",").map(Number) as [number, number, number];
      for (let bz = 0; bz < per; bz++)
        for (let by = 0; by < per; by++)
          for (let bx = 0; bx < per; bx++) {
            const c = {
              x: o.x + (cell[0] * per + bx + 0.5) * size,
              y: o.y + (cell[1] * per + by + 0.5) * size,
              z: o.z + (cell[2] * per + bz + 0.5) * size,
            };
            const position = bx + 128 * by + 16384 * bz;
            out.push({
              code,
              cell,
              position,
              name: `${sector.name} ${boxelNameAt(code, position)}`,
              mixed: sector.mixed,
              center: c,
              cubeLy: size,
              distanceLy: Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z),
            });
          }
    }
  }
  return out;
}

/**
 * A boxel's place on its mass code's global grid as one number (gx + 2^14 gy + 2^28 gz; the galaxy is under
 * 10,000 a-boxels across): what the recorded count is keyed on, so a pass over 1.7 M systems builds no strings.
 */
export function gridIdAt(code: MassCode, p: Xyz): number {
  const size = boxelCubeLy(code);
  const gx = Math.floor((p.x - SECTOR_ORIGIN.x) / size);
  const gy = Math.floor((p.y - SECTOR_ORIGIN.y) / size);
  const gz = Math.floor((p.z - SECTOR_ORIGIN.z) / size);
  return gx + gy * 16384 + gz * 268435456;
}

/** The same for an enumerated boxel (its centre lies inside its own cube). */
export function gridIdOf(b: Pick<ExpeditionBoxel, "code" | "center">): number {
  return gridIdAt(b.code, b.center);
}

/** The key two boxels share when they are the same one. */
export function boxelKey(b: Pick<ExpeditionBoxel, "code" | "cell" | "position">): string {
  return `${b.code}:${b.cell.join(",")}:${b.position}`;
}

/** The boxel of a code a point falls in, as a key (for bucketing the bio index). */
export function boxelKeyAt(code: MassCode, p: Xyz): string {
  const size = boxelCubeLy(code);
  const per = boxelsPerAxis(code);
  const g = (v: number, o: number) => Math.floor((v - o) / size);
  const gx = g(p.x, SECTOR_ORIGIN.x);
  const gy = g(p.y, SECTOR_ORIGIN.y);
  const gz = g(p.z, SECTOR_ORIGIN.z);
  const cell = [Math.floor(gx / per), Math.floor(gy / per), Math.floor(gz / per)];
  const position = gx - cell[0]! * per + 128 * (gy - cell[1]! * per) + 16384 * (gz - cell[2]! * per);
  return `${code}:${cell.join(",")}:${position}`;
}

/**
 * Counts recorded systems per boxel near a field, one mass code at a time, keyed by `gridIdAt`. A point with its
 * mass code counts only in the boxel of that code: a d boxel's systems estimate is d systems only, and counting
 * every system in the cube of every code had made bubble boxels look 20 times as recorded as they are
 * (2026-10-13: 1,620,948 against 71,134 within 1,000 ly of Sol). A point without a known code counts in all.
 */
export class RecordedCounter {
  private readonly maps: Map<number, number>[];
  private readonly reach: number[];
  constructor(
    private readonly center: Xyz,
    radiusLy: number,
    private readonly codes: readonly MassCode[],
  ) {
    this.maps = codes.map(() => new Map());
    // A point counts when its boxel's centre can be in the field: the radius plus the half-diagonal.
    this.reach = codes.map((c) => radiusLy + (boxelCubeLy(c) * Math.sqrt(3)) / 2);
  }
  add(x: number, y: number, z: number, code?: MassCode | null): void {
    const dx = Math.abs(x - this.center.x);
    const dy = Math.abs(y - this.center.y);
    const dz = Math.abs(z - this.center.z);
    for (let i = 0; i < this.codes.length; i++) {
      if (code && this.codes[i] !== code) continue;
      const r = this.reach[i]!;
      if (dx > r || dy > r || dz > r) continue;
      const m = this.maps[i]!;
      const k = gridIdAt(this.codes[i]!, { x, y, z });
      m.set(k, (m.get(k) ?? 0) + 1);
    }
  }
  countIn(b: Pick<ExpeditionBoxel, "code" | "center">): number {
    const i = this.codes.indexOf(b.code);
    return i < 0 ? 0 : (this.maps[i]!.get(gridIdOf(b)) ?? 0);
  }
}

/** Recorded systems per boxel from a list of points (tests and small sets). */
export function countRecorded(
  points: Iterable<Xyz & { code?: MassCode | null }>,
  center: Xyz,
  radiusLy: number,
  codes: readonly MassCode[],
): RecordedCounter {
  const c = new RecordedCounter(center, radiusLy, codes);
  for (const p of points) c.add(p.x, p.y, p.z, p.code);
  return c;
}

/** The denominator and numerator P(bio) is read from: the recently updated systems where the table has them. */
function knownOf(c: EvCell): number {
  return c.knownRecent ?? c.known;
}
export function pBioOf(c: EvCell): number {
  const k = knownOf(c);
  return k > 0 ? (c.knownRecent != null ? (c.bioRecent ?? 0) : c.bio) / k : 0;
}

/** The table cell a boxel scores from: its region's when it has enough known systems, else its mass code's. */
export function evCellFor(table: EvTable, region: string | null, code: MassCode): { cell: EvCell; regional: boolean } {
  const c = region ? table.cells[`${region}|${code}`] : undefined;
  return c && knownOf(c) >= MIN_KNOWN && c.dss > 0 ? { cell: c, regional: true } : { cell: table.byMass[code]!, regional: false };
}

/** One genus's key across sources: "Bark Mounds" / "Bark Mound", "Amphora Plant" / "Amphora", any case. */
export function genusKey(g: string): string {
  return g.toLowerCase().replace(/[^a-z]/g, "").replace(/plant$/, "").replace(/s$/, "");
}

/**
 * Mean first-landing value of each genus in `genera` order (base credits, before the first footfall
 * factor): its species' values weighted by `weightOf` (codex log counts), a plain mean where none is known.
 */
export function genusValues(
  genera: readonly string[],
  species: readonly { genus: string; name: string; price: number | null }[],
  weightOf: (name: string) => number,
): number[] {
  return genera.map((g) => {
    const k = genusKey(g);
    const rows = species.filter((s) => genusKey(s.genus) === k && s.price != null && s.price > 0);
    if (!rows.length) return 0;
    const w = rows.map((s) => weightOf(s.name));
    const sum = w.reduce((a, x) => a + x, 0);
    return sum > 0
      ? rows.reduce((a, s, i) => a + s.price! * w[i]!, 0) / sum
      : rows.reduce((a, s) => a + s.price!, 0) / rows.length;
  });
}

export interface BoxelScore {
  /** Expected first-footfall credits in the boxel's unrecorded systems. */
  ev: number;
  systems: number;
  /** Systems left to fly: the estimate less the commander's own visits or the barren ones, whichever is more. */
  remaining: number;
  /** Systems somebody flew since 2025 and found without biology. */
  barren: number;
  pBio: number;
  bioBodiesPerSystem: number;
  /** Expected bio systems already in the bio index (recorded), capped at the expected total. */
  recorded: number;
  /** The genera that carry most of the value, with their share of it. */
  topGenera: { genus: string; share: number }[];
  regional: boolean;
}

export function boxelEV(
  b: ExpeditionBoxel,
  ctx: {
    table: EvTable;
    region: string | null;
    genusValue: readonly number[];
    recorded?: number;
    visited?: number;
    barren?: number;
    /**
     * The boxel's own size where its known numbers tell it (server/huntStarPredictor.ts serialBoxelSize, 5+ known;
     * owner 2026-12-05: "Same size estimate for exobiology - yes"), in place of the region's.
     */
    systems?: number | null;
  },
): BoxelScore {
  const { cell, regional } = evCellFor(ctx.table, ctx.region, b.code);
  const base = ctx.table.byMass[b.code]!;
  const spb =
    ctx.systems != null && ctx.systems > 0
      ? ctx.systems
      : regional && cell.sysPerBoxel && (cell.boxelsEstimated ?? 0) >= MIN_BOXELS_ESTIMATED
        ? cell.sysPerBoxel
        : (base.sysPerBoxel ?? 0);
  /*
    How often a system has biology, and how many bodies then, from the mass code over the whole galaxy; the
    region decides only which genera (2.8, his 153 boxels with 3+ systems visited): the regional P(bio) still
    carries how much of the region's signal data was uploaded — 15 % for his Inner Scutum-Centaurus Arm d boxels,
    which held 36 %, and 22 % for his Inner Orion Spur ones, which held 14 % — and ranked his boxels 0.27 against
    what they held, the mass code's 0.38, with the genus mix kept regional (value 0.27 against 0.25).
  */
  const pBio = pBioOf(base);
  const bodies = base.bio > 0 ? base.bioBodies / base.bio : 0;
  const parts = cell.genera.map((n, i) => (cell.dss > 0 ? (n / cell.dss) * (ctx.genusValue[i] ?? 0) : 0));
  const perBody = parts.reduce((a, x) => a + x, 0);
  /*
    Flown already: his own systems, or the ones Spansh has without biology since 2025, whichever is more (his
    uploads are among Spansh's, so adding the two would count them twice). Only lowers a score.
  */
  const barren = ctx.barren ?? 0;
  const remaining = Math.max(0, spb - Math.max(ctx.visited ?? 0, barren));
  const expectedBio = remaining * pBio;
  const recorded = Math.min(expectedBio, ctx.recorded ?? 0);
  const ev = (expectedBio - recorded) * bodies * perBody * FIRST_FOOTFALL_FACTOR;
  const topGenera = parts
    .map((v, i) => ({ genus: ctx.table.genera[i]!, share: perBody > 0 ? v / perBody : 0 }))
    .filter((g) => g.share > 0)
    .sort((a, c) => c.share - a.share)
    .slice(0, 3);
  return { ev, systems: spb, remaining, barren, pBio, bioBodiesPerSystem: bodies, recorded, topGenera, regional };
}

/**
 * Credits per jump if the boxel is flown whole: the jumps to reach its centre plus one per system in it.
 * A huge boxel's total is large, and so is the flying it takes to collect it.
 */
export function evPerJump(
  score: Pick<BoxelScore, "ev" | "systems"> & { remaining?: number },
  distanceLy: number,
  jumpRangeLy: number,
): { jumps: number; evPerJump: number } {
  const jumps = Math.max(1, Math.ceil(distanceLy / Math.max(1, jumpRangeLy))) + Math.max(1, Math.round(score.remaining ?? score.systems));
  return { jumps, evPerJump: score.ev / jumps };
}

/**
 * Does a species' position rule allow the boxel, with the boxel's half-diagonal as slack (any of its
 * systems may be on the right side)? True for a species without one.
 */
export function boxelPassesSpatialGate(speciesId: string, b: ExpeditionBoxel, catalogue: SpatialCatalogue | null): boolean {
  return boxelSpatialFactor(speciesId, b, catalogue) > 0;
}

/**
 * How much of a species' chance its position rule leaves in the boxel: 1 where the rule is met (with the same
 * slack as {@link boxelPassesSpatialGate}), the gate's soft factor where only its soft band is reached, 0 beyond.
 */
export function boxelSpatialFactor(speciesId: string, b: ExpeditionBoxel, catalogue: SpatialCatalogue | null): number {
  const gate = gateForSpeciesId(speciesId);
  if (!gate) return 1;
  const v = evaluateSpatialGate(speciesId, b.center, catalogue);
  if (!v) return 1;
  if (v.passes) return 1;
  const slack = (b.cubeLy * Math.sqrt(3)) / 2;
  if (v.beyond) return v.distanceLy + slack >= v.thresholdLy ? 1 : 0;
  if (v.distanceLy - slack <= v.thresholdLy) return 1;
  if (v.planetary && v.planetary.distanceLy - slack <= v.planetary.withinLy) return 1;
  if (v.record && v.record.distanceLy - slack <= v.record.withinLy) return 1;
  return gate.softBandLy != null && v.distanceLy - slack <= gate.softBandLy ? (gate.softFactor ?? 0.5) : 0;
}

/**
 * Expected bodies of one species in the boxel's unrecorded systems: the bio bodies the boxel holds x how
 * often a DSS'd bio body carries the genus x the species' share of its genus; nothing where its position
 * rule cannot be met.
 */
export function boxelEVForSpecies(
  b: ExpeditionBoxel,
  ctx: {
    table: EvTable;
    region: string | null;
    genus: string;
    speciesId: string;
    shareInGenus: number;
    catalogue: SpatialCatalogue | null;
    recorded?: number;
    barren?: number;
  },
): { bodies: number; passesGate: boolean } {
  const factor = boxelSpatialFactor(ctx.speciesId, b, ctx.catalogue);
  const passesGate = factor > 0;
  if (!passesGate) return { bodies: 0, passesGate };
  const s = boxelEV(b, { table: ctx.table, region: ctx.region, genusValue: [], recorded: ctx.recorded, barren: ctx.barren });
  const { cell } = evCellFor(ctx.table, ctx.region, b.code);
  const gi = ctx.table.genera.findIndex((g) => genusKey(g) === genusKey(ctx.genus));
  const pGenus = gi >= 0 && cell.dss > 0 ? cell.genera[gi]! / cell.dss : 0;
  const bioSystems = Math.max(0, s.remaining * s.pBio - s.recorded);
  return { bodies: bioSystems * s.bioBodiesPerSystem * pGenus * ctx.shareInGenus * factor, passesGate };
}

/**
 * What a boxel's system numbers follow: "Synuefai EB-R c4" → "Synuefai EB-R c4-", and for boxel 0, whose
 * number the game leaves out, "Swoilz AA-A d" → "Swoilz AA-A d" (its systems are "… d23").
 */
export function systemPrefixOf(boxelName: string): string {
  return /[a-h]\d+$/i.test(boxelName) ? `${boxelName}-` : boxelName;
}

/**
 * The procedural names of a boxel's systems nobody has recorded, for the in-game target: `<boxel>-0` up to
 * the estimate of how many it holds, without the ones in `known` (case-insensitive), capped at `limit`.
 */
export function candidateSystems(b: ExpeditionBoxel, systems: number, known: ReadonlySet<string>, limit = 200): string[] {
  if (!b.name) return [];
  const out: string[] = [];
  const n = Math.max(1, Math.ceil(systems));
  const prefix = systemPrefixOf(b.name);
  for (let i = 0; i < n && out.length < limit; i++) {
    const name = `${prefix}${i}`;
    if (!known.has(name.toLowerCase())) out.push(name);
  }
  return out;
}

/** The most names of each part a card is sent; the counts are whole. */
export const CANDIDATE_NAMES_MAX = 500;

/**
 * A boxel's systems nobody has logged, in two parts (owner 2026-12-04: "a boxel with less than 200 systems will always
 * show systems that do not exist"). A boxel's systems are numbered 0 .. N-1 with no hole, so every number below the
 * highest one known exists: `sure` lists those nobody logged (a nebula can take a number too: `notSystems`). Past the
 * highest known number nothing says how far the boxel goes: `maybe` runs from there to the tables' estimate, and may
 * not exist. Each part at most CANDIDATE_NAMES_MAX names, with its whole count.
 */
export function candidateParts(
  b: ExpeditionBoxel,
  estimate: number,
  known: ReadonlySet<string>,
  notSystems: ReadonlySet<number> = new Set(),
  rank?: (n: number) => number,
): { sure: string[]; sureCount: number; maybe: string[]; maybeCount: number; highestKnown: number | null } {
  const empty = { sure: [], sureCount: 0, maybe: [], maybeCount: 0, highestKnown: null };
  if (!b.name) return empty;
  const prefix = systemPrefixOf(b.name);
  const low = prefix.toLowerCase();
  let highest = -1;
  for (const k of known) {
    if (!k.startsWith(low)) continue;
    const rest = k.slice(low.length);
    if (/^\d+$/.test(rest)) highest = Math.max(highest, Number(rest));
  }
  const sureNums: number[] = [];
  for (let i = 0; i < highest; i++) if (!notSystems.has(i) && !known.has(`${low}${i}`)) sureNums.push(i);
  const top = Math.max(highest + 1, Math.ceil(estimate));
  const maybeNums: number[] = [];
  for (let i = highest + 1; i < top; i++) if (!notSystems.has(i)) maybeNums.push(i);
  // The likeliest for the hunt's target first (the predicted star's share), then by number; then cut.
  const cut = (nums: number[]) =>
    (rank ? [...nums].sort((x, y) => rank(y) - rank(x) || x - y) : nums).slice(0, CANDIDATE_NAMES_MAX).map((i) => `${prefix}${i}`);
  return {
    sure: cut(sureNums),
    sureCount: sureNums.length,
    maybe: cut(maybeNums),
    maybeCount: maybeNums.length,
    highestKnown: highest >= 0 ? highest : null,
  };
}

export const EXPEDITION_CODES: readonly MassCode[] = MASS_CODE_LETTERS.filter((c) => c >= "c");

/** A boxel back from its key (`boxelKey`), measured from `from`; null for a malformed key. */
export function boxelFromKey(key: string, names: SectorNames | null, from: Xyz): ExpeditionBoxel | null {
  const m = /^([a-h]):(-?\d+),(-?\d+),(-?\d+):(\d+)$/.exec(key.trim());
  if (!m) return null;
  const code = m[1] as MassCode;
  const cell: [number, number, number] = [Number(m[2]), Number(m[3]), Number(m[4])];
  const position = Number(m[5]);
  const per = boxelsPerAxis(code);
  const bx = position % 128;
  const by = Math.floor(position / 128) % 128;
  const bz = Math.floor(position / 16384);
  if (bx >= per || by >= per || bz >= per) return null;
  const size = boxelCubeLy(code);
  const center = {
    x: SECTOR_ORIGIN.x + (cell[0] * per + bx + 0.5) * size,
    y: SECTOR_ORIGIN.y + (cell[1] * per + by + 0.5) * size,
    z: SECTOR_ORIGIN.z + (cell[2] * per + bz + 0.5) * size,
  };
  const sector = names?.byCell.get(cell.join(",")) ?? null;
  return {
    code,
    cell,
    position,
    name: sector ? `${sector.name} ${boxelNameAt(code, position)}` : null,
    mixed: sector?.mixed ?? false,
    center,
    cubeLy: size,
    distanceLy: Math.hypot(center.x - from.x, center.y - from.y, center.z - from.z),
  };
}
