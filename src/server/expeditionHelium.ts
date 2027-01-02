/**
 * The Expedition's "High helium": boxels by what they read themselves. All of a boxel's gas giants hold about the same
 * share of helium, so one reading tells its other systems too, and from about 30 % its gas giants turn helium-rich
 * (shared/heliumRich.ts). What a boxel reads, the surest first:
 * - his own gas giant scans there;
 * - EDAstro's, in the shipped files: every boxel from 29.5 % up, and all of mass codes a, f, g and h that were read;
 * - what its arrival stars' temperature goes with (b to e, the metallicity file; his own stars where the file has none):
 *   said as expected, not measured (shared/heliumFromStars.ts).
 *
 * A boxel nothing has read is not listed: this search finds readings, it does not guess.
 */
import { boxelFinished, huntLookupFor, lookupSystems, systemStateOf } from "./galaxyHuntLookups.js";
import { barrenIn, loadBarrenTable } from "./boxelBarren.js";
import { loadHeliumTable } from "./boxelHelium.js";
import { fileMetalOf, HELIUM_METAL_CODES, loadMetalTable, metalBoxelsIn, type MetalTable } from "./boxelMetal.js";
import { boxelEV, gridIdOf, loadEvTable, loadSectorNames, RecordedCounter, systemPrefixOf } from "./expedition.js";
import { boxelAt, codesNamed, gridBoxOf, placerFor, sectorCellOf, type Place, type PlacedBoxel, type SearchArea } from "./expeditionNames.js";
import { boxelProofs } from "./boxelProof.js";
import { DEFAULT_JUMP_RANGE_LY, dtoOf, genusValueTable, leftOutBy, provenWords, recordedInBoxels, type ExpeditionDeps, type ProvenFilter } from "./expeditionRows.js";
import type { KnownBoxels } from "./knownBoxels.js";
import { registerGalaxyCache, touchGalaxyMemory } from "./galaxyMemory.js";
import type { GameStateStore } from "./gameState.js";
import { boxelOfAddress, ownBoxels, type OwnBoxel } from "./ownBoxels.js";
import { runSliced } from "./sliced.js";
import { boxelMetalFor } from "./systemMetal.js";
import { heliumIn } from "./systemScanFacts.js";
import { boxelsPerAxis, MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";
import { nameFits, type BoxelNameFilter } from "../shared/boxelNameFilter.js";
import type { BoxelHeliumDTO, ExpeditionBoxelDTO, ExpeditionFieldDTO } from "../shared/dto/expedition.js";
import { factorForHelium, heliumFromFactor, starReadingHolds } from "../shared/heliumFromStars.js";
import { heliumRichShare } from "../shared/heliumRich.js";
import { regionForCoords } from "../shared/regionMap.js";

type Xyz = { x: number; y: number; z: number };
type Source = BoxelHeliumDTO["from"];
const SOURCES: readonly Source[] = ["scan", "edastro", "star", "ownStar"];

/** A reading as the files and his scans give it: helium in %, or a star's temperature factor. */
interface Reading {
  value: number;
  n: number;
  from: Source;
}
type Grid = readonly [number, number, number];
type Each = (base: number, code: MassCode, g: Grid, r: Reading) => void;

/** A reading in words of helium; null for a star reading that cannot say. */
export function heliumOfReading(code: MassCode, r: Reading): BoxelHeliumDTO | null {
  const measured = r.from === "scan" || r.from === "edastro";
  const h = measured ? { pct: r.value, margin: 0 } : heliumFromFactor(code, r.value, r.n);
  if (!h) return null;
  // The curve is as sure as several gas giants, so the share for several is the one to take.
  const rich = heliumRichShare(h.pct, measured ? r.n : 2);
  return { pct: h.pct, from: r.from, n: r.n, ...(measured ? {} : { margin: h.margin }), ...(rich != null ? { rich } : {}) };
}

/** A boxel's place on its mass code's grid, from its base address (z, then y, then x from the low end: shared/id64.ts). */
function gridOfBase(base: number): { code: MassCode; g: Grid } {
  const mc = base % 8;
  const cell = (base - mc) / 8;
  const zSpan = 2 ** (14 - mc);
  const ySpan = 2 ** (13 - mc);
  const z = cell % zSpan;
  const rest = (cell - z) / zSpan;
  const y = rest % ySpan;
  return { code: MASS_CODE_LETTERS[mc]!, g: [(rest - y) / ySpan, y, z] };
}

/** Whether a boxel of the code at a place of the grid has the name's letters and number. */
function placeFits(name: BoxelNameFilter, code: MassCode): (x: number, y: number, z: number) => boolean {
  const last = boxelsPerAxis(code) - 1;
  return (x, y, z) => nameFits(name, code, (x & last) + 128 * (y & last) + 16384 * (z & last));
}

/** What the shipped files (or the downloaded metallicity file) read from `min` % up in the area, each boxel once. */
function* fileReadings(root: string, area: SearchArea, min: number, name: BoxelNameFilter | null, each: Each): Generator<void, void> {
  const rich = loadHeliumTable(root);
  const giants = loadMetalTable(root, "boxel-metal-he.bin");
  const stars = loadMetalTable(root);
  const codes = name ? codesNamed(name) : MASS_CODE_LETTERS;
  const byGiants = (code: MassCode): boolean => !!giants && HELIUM_METAL_CODES.includes(code);
  if (rich)
    for (const [base, h] of rich.boxels) {
      if (h.helium < min) continue;
      const { code, g } = gridOfBase(base);
      if (codes.includes(code) && !byGiants(code) && (!name || placeFits(name, code)(g[0], g[1], g[2]))) each(base, code, g, { value: h.helium, n: h.systems, from: "edastro" });
    }
  yield;
  for (const code of codes) {
    const mc = MASS_CODE_LETTERS.indexOf(code);
    const box = gridBoxOf(area, code);
    const fits = name ? placeFits(name, code) : null;
    if (byGiants(code)) yield* metalBoxelsIn(giants, mc, box, min, (base, x, y, z, value, n) => each(base, code, [x, y, z], { value, n, from: "edastro" }), fits);
    else
      yield* metalBoxelsIn(
        stars,
        mc,
        box,
        factorForHelium(code, min),
        (base, x, y, z, value, n) => {
          // Measured is surer than its stars, also where it reads less than was asked for.
          if (starReadingHolds(value, n) && !rich?.boxels.has(base)) each(base, code, [x, y, z], { value, n, from: "star" });
        },
        fits,
      );
  }
}

/**
 * What he read of each boxel he has flown, kept: a scan changes only the boxel he is in, a flown system its own, and other
 * journals (`historyRevision`) or another metallicity file all of them.
 */
interface OwnReadings {
  history: unknown;
  stars: MetalTable | null;
  boxels: Map<number, { flown: number; reading: Reading | null }>;
}
const ownKept = new WeakMap<GameStateStore, OwnReadings>();

/** What his own scans read of the boxels he has flown in the area: gas giants first, else (b to e) arrival stars. */
function* ownReadings(store: GameStateStore, root: string, inArea: (code: MassCode, g: Grid) => boolean): Generator<void, Map<number, Reading>> {
  const out = new Map<number, Reading>();
  const stars = loadMetalTable(root);
  let kept = ownKept.get(store);
  if (!kept || kept.history !== store.historyRevision || kept.stars !== stars) ownKept.set(store, (kept = { history: store.historyRevision, stars, boxels: new Map() }));
  const p = store.commanderPos;
  const here = p && store.currentSystem ? { name: store.currentSystem, pos: [p.x, p.y, p.z] as [number, number, number] } : null;
  const inNow = store.currentSystemAddress != null ? boxelOfAddress(store.currentSystemAddress)?.base : null;
  let n = 0;
  for (const [base, b] of ownBoxels(store)) {
    if (++n % 1024 === 0) yield;
    if (!inArea(b.code, gridOfBase(base).g)) continue;
    let had = kept.boxels.get(base);
    if (had?.flown !== b.systems.length || base === inNow) {
      kept.boxels.set(base, (had = { flown: b.systems.length, reading: ownReadingOf(store, root, stars, base, b, here) }));
      yield;
    }
    if (had.reading) out.set(base, had.reading);
  }
  return out;
}

function ownReadingOf(store: GameStateStore, root: string, stars: MetalTable | null, base: number, b: OwnBoxel, here: Parameters<typeof boxelMetalFor>[4]): Reading | null {
  const read = b.systems.flatMap((s) => heliumIn(store, s.addr) ?? []);
  if (read.length) return { value: read.reduce((a, x) => a + x, 0) / read.length, n: read.length, from: "scan" };
  // The stars' file has his boxel already, or its mass code goes by gas giants alone.
  if (HELIUM_METAL_CODES.includes(b.code) || fileMetalOf(stars, MASS_CODE_LETTERS.indexOf(b.code), base)) return null;
  const first = b.systems[0]!;
  const m = boxelMetalFor(store, root, first.name, first.addr, here, b.systems.map((s) => [s.addr, s.name] as const))?.metal;
  return m?.from === "scan" ? { value: m.factor, n: m.witnesses, from: "ownStar" } : null;
}

interface Hit {
  code: MassCode;
  g: Grid;
  place: Place;
  helium: BoxelHeliumDTO;
  /** What it is ordered by, least first, and by its distance after that. */
  order: number;
}

/** The first `limit` hits by their order, kept as they come. */
class First {
  readonly hits: Hit[] = [];
  count = 0;
  constructor(
    private readonly limit: number,
    private readonly high: boolean,
  ) {}
  /** The boxel the ship is in comes first of the near ones: its centre may be further off than a neighbour's. */
  private static nearOrder(place: Place): number {
    return place.here ? -1 : (place.detourLy ?? place.distanceLy);
  }
  /** A search for the nearest, already full of nearer ones: the hit is counted and nothing more. */
  tooFar(place: Place): boolean {
    const last = this.hits[this.limit - 1];
    if (this.high || !last || First.nearOrder(place) <= last.order) return false;
    this.count++;
    return true;
  }
  add(code: MassCode, g: Grid, place: Place, helium: BoxelHeliumDTO): void {
    this.count++;
    const order = this.high ? -helium.pct : First.nearOrder(place);
    const before = (h: Hit): boolean => h.order < order || (h.order === order && h.place.distanceLy <= place.distanceLy);
    const { hits } = this;
    if (hits.length >= this.limit && before(hits[hits.length - 1]!)) return;
    let lo = 0;
    let hi = hits.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (before(hits[mid]!)) lo = mid + 1;
      else hi = mid;
    }
    hits.splice(lo, 0, { code, g, place, helium, order });
    if (hits.length > this.limit) hits.pop();
  }
}

/** Every reading over the galaxy that meets a search, packed: kept, as the HUD asks for the nearest after each jump. */
interface GalaxyList {
  bases: Float64Array;
  values: Float32Array;
  ns: Uint8Array;
  from: Uint8Array;
}
/** Past this many the search is so wide that the nearest are close by anyway: no list is made. */
const LIST_MAX = 400_000;
const LIST = "helium-list";
let galaxyList: { key: string; stars: MetalTable | null; list: GalaxyList | null } | null = null;
registerGalaxyCache(LIST, () => {
  galaxyList = null;
});

function* listOf(root: string, min: number, name: BoxelNameFilter | null): Generator<void, GalaxyList | null> {
  const key = `${root}|${min}|${name?.text ?? ""}`;
  const stars = loadMetalTable(root);
  touchGalaxyMemory(LIST);
  if (galaxyList?.key === key && galaxyList.stars === stars) return galaxyList.list;
  const bases: number[] = [];
  const values: number[] = [];
  const ns: number[] = [];
  const from: number[] = [];
  let full = false;
  const steps = fileReadings(root, { kind: "galaxy", from: { x: 0, y: 0, z: 0 } }, min, name, (base, _code, _g, r) => {
    if (full) return;
    if (bases.length >= LIST_MAX) return void (full = true);
    bases.push(base);
    values.push(r.value);
    ns.push(r.n);
    from.push(SOURCES.indexOf(r.from));
  });
  while (!full && !steps.next().done) yield;
  const list = full ? null : { bases: Float64Array.from(bases), values: Float32Array.from(values), ns: Uint8Array.from(ns), from: Uint8Array.from(from) };
  galaxyList = { key, stars, list };
  return list;
}

interface Ask {
  root: string;
  store: GameStateStore | null;
  min: number;
  high: boolean;
  name: BoxelNameFilter | null;
  limit: number;
}

/** The area's readings that meet the search, the first `limit` of them. `list`: from it instead of the files. */
function* readingsIn(area: SearchArea, q: Ask, list: GalaxyList | null = null): Generator<void, First> {
  const first = new First(q.limit, q.high);
  const placers = new Map(MASS_CODE_LETTERS.map((c) => [c, placerFor(area, c)]));
  // What reaches this has the name and `min` already (fileReadings), but for his own.
  const consider: Each = (_base, code, g, r) => {
    const place = placers.get(code)!(g[0], g[1], g[2]);
    if (!place) return;
    if (first.tooFar(place)) return;
    const helium = heliumOfReading(code, r);
    if (helium) first.add(code, g, place, helium);
  };
  const own = q.store
    ? yield* ownReadings(q.store, q.root, (code, g) => (!q.name || placeFits(q.name, code)(g[0], g[1], g[2])) && !!placers.get(code)!(g[0], g[1], g[2]))
    : new Map<number, Reading>();
  for (const [base, r] of own) {
    const { code, g } = gridOfBase(base);
    if ((heliumOfReading(code, r)?.pct ?? -1) >= q.min) consider(base, code, g, r);
  }
  // His own readings stand over the files' for the same boxel.
  if (list)
    for (let i = 0; i < list.bases.length; i++) {
      if (i % 16_384 === 0) yield;
      const base = list.bases[i]!;
      if (own.has(base)) continue;
      const { code, g } = gridOfBase(base);
      consider(base, code, g, { value: list.values[i]!, n: list.ns[i]!, from: SOURCES[list.from[i]!]! });
    }
  else
    yield* fileReadings(q.root, area, q.min, q.name, (base, code, g, r) => {
      if (!own.has(base)) consider(base, code, g, r);
    });
  return first;
}

/** Out to where a whole-galaxy search looks for the nearest before it goes over the whole file, and after. */
const NEAR_LY = [1000, 2000, 4000];
const FAR_LY = [8000, 16_000, 32_000, 64_000, 128_000];
/** Where a whole-galaxy search for the highest starts: no use in reading millions of low ones to drop them again. */
const HIGH_FROM = [32, 29.5, 27.6, 26];

function* readingsInGalaxy(from: Xyz, q: Ask): Generator<void, { first: First; withinLy?: number }> {
  if (q.high) {
    // Letters leave few enough to take them all at once.
    for (const min of [...(q.name?.pair != null ? [] : HIGH_FROM.filter((m) => m > q.min)), q.min]) {
      const list = yield* listOf(q.root, min, q.name);
      const first = yield* readingsIn({ kind: "galaxy", from }, { ...q, min }, list);
      if (first.count >= q.limit || min === q.min) return { first };
    }
  }
  const near = function* (rings: readonly number[]): Generator<void, { first: First; withinLy: number } | null> {
    for (const radiusLy of rings) {
      const first = yield* readingsIn({ kind: "sphere", from, radiusLy }, q);
      if (first.count >= q.limit) return { first, withinLy: radiusLy };
    }
    return null;
  };
  const close = yield* near(NEAR_LY);
  if (close) return close;
  const list = yield* listOf(q.root, q.min, q.name);
  const far = list ? null : yield* near(FAR_LY);
  return far ?? { first: yield* readingsIn({ kind: "galaxy", from }, q, list) };
}

export interface HeliumQuery {
  from: Xyz;
  jumpRangeLy: number | null;
  min: number;
  first: "near" | "high";
  name: BoxelNameFilter | null;
  open: boolean;
  limit: number;
  /** A sphere of this radius, a route to `to` within `widthLy` of its line, or the whole galaxy. */
  radiusLy: number;
  to: Xyz | null;
  widthLy: number;
  galaxy: boolean;
  visitedPoints: readonly (Xyz & { code?: MassCode | null })[];
  proven: ProvenFilter;
  /** Asks what is known in the boxels found (knownBoxels.ts). */
  askAbout: (boxels: readonly PlacedBoxel[]) => Promise<void>;
}

/** Finished boxels are only known once they are listed: this many more are picked, to fill the places of those left out. */
const SPARE = 60;
/** How many systems a boxel holds too: with a size asked for, this many of the readings are picked and the list is filled from them. */
const SIZED = 4_000;

export async function heliumField(q: HeliumQuery, deps: ExpeditionDeps & { knownBoxels: KnownBoxels }): Promise<ExpeditionFieldDTO> {
  const { root } = deps;
  const table = loadEvTable(root);
  const names = loadSectorNames(root);
  const jumpRangeLy = q.jumpRangeLy && q.jumpRangeLy > 0 ? q.jumpRangeLy : DEFAULT_JUMP_RANGE_LY;
  const sector = q.name?.sector ? sectorCellOf(names, q.name.sector) : null;
  const noSector = q.name?.sector && !sector ? q.name.sector : null;
  // A sector's name says where: the whole of it, however far off.
  const galaxy = q.galaxy && !sector;
  const to = q.galaxy || sector ? null : q.to;
  const area: SearchArea = sector
    ? { kind: "sector", from: q.from, ...sector }
    : to
      ? { kind: "route", from: q.from, to, widthLy: q.widthLy }
      : { kind: "sphere", from: q.from, radiusLy: q.radiusLy };
  const sized = q.proven.from != null || q.proven.to != null;
  const ask: Ask = { root, store: deps.store ?? null, min: q.min, high: q.first === "high", name: q.name, limit: sized ? SIZED : q.limit + (q.open ? SPARE : 0) };
  const got: { first: First; withinLy?: number } = noSector
    ? { first: new First(0, false) }
    : await runSliced(galaxy ? readingsInGalaxy(q.from, ask) : wrap(readingsIn(area, ask)));
  let finishedOut = 0;
  const found: { b: PlacedBoxel; helium: BoxelHeliumDTO; look: ReturnType<typeof huntLookupFor> }[] = [];
  for (const h of got.first.hits) {
    if (!sized && found.length >= q.limit) break;
    const b = boxelAt(h.code, h.g[0], h.g[1], h.g[2], h.place, names);
    const look = b.name ? huntLookupFor(systemPrefixOf(b.name)) : null;
    if (q.open && boxelFinished(look)) {
      finishedOut++;
      continue;
    }
    found.push({ b, helium: h.helium, look });
  }
  const all = found.map((r) => r.b);
  await q.askAbout(all);
  const recorded = await recordedInBoxels(deps.index, all);
  const mine = new RecordedCounter(q.from, all.reduce((far, b) => Math.max(far, b.distanceLy), 0), [...new Set(all.map((b) => b.code))]);
  for (const p of q.visitedPoints) mine.add(p.x, p.y, p.z, p.code);
  const barrenTable = loadBarrenTable(root);
  const genusValue = genusValueTable(table, deps);
  const proofOf = boxelProofs({ root, store: deps.store }, deps.knownBoxels);
  const out = { unknown: 0, size: 0 };
  const rows = found.flatMap((r) => {
    const { b, look } = r;
    const counted = { recorded: recorded.countIn(b), visited: mine.countIn(b), barren: barrenIn(barrenTable, b.code, gridIdOf(b)) };
    const proof = proofOf(b, look, counted);
    // What was read there was read in a system.
    if (!proof.known) Object.assign(proof, { known: 1, least: 1 });
    if (!leftOutBy(q.proven, proof)) return [{ ...r, counted, proof }];
    out.size++;
    return [];
  });
  const boxels = rows.slice(0, q.limit).map(({ b, helium, look, counted, proof }): ExpeditionBoxelDTO => {
    const region = deps.regionMap ? regionForCoords(deps.regionMap, b.center.x, b.center.y, b.center.z) : null;
    const s = boxelEV(b, { table, region, genusValue, ...counted, systems: proof.size, least: proof.least });
    const known = look ? Object.values(lookupSystems(look)) : null;
    return {
      ...dtoOf(b, region, s, counted.recorded, jumpRangeLy, counted.visited, b.detourLy, proof),
      helium: { ...helium, pct: Math.round(helium.pct * 10) / 10 },
      ...(b.detourLy != null ? { detourLy: Math.round(b.detourLy), offLy: Math.round(b.offLy ?? 0), along: Math.round((b.t ?? 0) * 1000) / 1000 } : {}),
      ...(look && known
        ? { spansh: { known: known.length, whole: known.filter((f) => systemStateOf(f) === "whole").length, fetchedAt: look.fetchedAt, ...(look.source ? { source: look.source } : {}) } }
        : {}),
    };
  });
  return {
    from: q.from,
    radiusLy: q.radiusLy,
    jumpRangeLy,
    scored: sized ? rows.length : got.first.count,
    skipped: [],
    species: null,
    target: `helium:${q.min}`,
    to,
    widthLy: to ? q.widthLy : null,
    ...(galaxy ? { galaxy: true } : {}),
    ...(q.name ? { name: q.name.text } : {}),
    ...(sector ? { sector: sector.name } : {}),
    ...(noSector ? { noSector } : {}),
    ...(q.open ? { open: true as const, ...(finishedOut ? { finishedOut } : {}) } : {}),
    ...provenWords(q.proven, out),
    ...(sized && got.first.count > got.first.hits.length ? { knownLeft: got.first.count - got.first.hits.length } : {}),
    helium: { min: q.min, first: q.first, ...(got.withinLy ? { withinLy: got.withinLy } : {}), full: loadMetalTable(root)?.from === "spansh" },
    rule: null,
    boxels,
    builtAt: table.builtAt,
  };
}

function* wrap(steps: Generator<void, First>): Generator<void, { first: First }> {
  return { first: yield* steps };
}
