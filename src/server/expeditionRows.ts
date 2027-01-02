/**
 * What every Expedition search does with one boxel, whatever it looks for: its row for the drawer, the systems recorded
 * in it, its size by what a look-up knows. Used by the scored field (expeditionService.ts) and the helium search
 * (expeditionHelium.ts).
 */
import type { GameStateStore } from "./gameState.js";
import type { BioIndex } from "./bioIndex.js";
import { runSliced, SLICE } from "./sliced.js";
import { lookupPrice, type PriceIndex } from "./priceList.js";
import type { RegionMapData } from "../shared/regionMap.js";
import type { SpatialCatalogue } from "../shared/spatialGates.js";
import type { SpeciesEntry } from "../shared/types.js";
import type { ExpeditionBoxelDTO, ExpeditionFieldDTO } from "../shared/dto/expedition.js";
import { BOXEL_BIO_RATES } from "../shared/boxelBioRates.js";
import { boxelCubeLy, MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";
import { SECTOR_ORIGIN } from "../shared/sectorName.js";
import type { BoxelProof } from "./boxelProof.js";
import type { KnownBoxels } from "./knownBoxels.js";
import {
  boxelKey,
  evPerJump,
  genusKey,
  genusValues,
  gridIdAtPlace,
  gridIdOf,
  RecordedCounter,
  type boxelEV,
  type EvTable,
  type ExpeditionBoxel,
} from "./expedition.js";

type Xyz = { x: number; y: number; z: number };

/** Used when the journals have not shown a jump range yet. */
export const DEFAULT_JUMP_RANGE_LY = 50;
/** A whole-galaxy hunt counts recorded systems this far from the ship: everywhere. */
export const GALAXY_REACH_LY = 1_000_000;

export interface ExpeditionDeps {
  root: string;
  index: BioIndex | null;
  prices: PriceIndex;
  species: readonly SpeciesEntry[];
  regionMap: RegionMapData | null;
  catalogue: SpatialCatalogue | null;
  /** The commander's journals, for his own readings of a boxel (helium) and the systems he scanned whole. */
  store?: GameStateStore | null;
  /** Where the known boxels come from (knownBoxels.ts); a test's own. */
  knownBoxels?: KnownBoxels;
}

/** Which boxels a search takes by what is known of them (boxelProof.ts). */
export interface ProvenFilter {
  /** Only the ones somebody knows a system of. */
  only: boolean;
  /** Only the ones that hold at least so many systems, and no more than so many, by the numbers known in them. */
  from: number | null;
  to: number | null;
}

export function provenFilter(q: { known?: boolean; systemsFrom?: number | null; systemsTo?: number | null }): ProvenFilter {
  const n = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) && v >= 1 ? Math.round(v) : null);
  const from = n(q.systemsFrom);
  const to = n(q.systemsTo);
  return { only: q.known === true || from != null || to != null, from, to };
}

/** Why a boxel is left out: nobody knows a system there, or it is of another size; null: it stays. */
export function leftOutBy(f: ProvenFilter, p: BoxelProof): "unknown" | "size" | null {
  if (f.only && !p.known) return "unknown";
  return (f.from != null && p.least < f.from) || (f.to != null && p.least > f.to) ? "size" : null;
}

/** What a search says of it in its answer. */
export const provenWords = (f: ProvenFilter, out: { unknown: number; size: number }): Partial<ExpeditionFieldDTO> => ({
  ...(f.only ? { known: true as const } : {}),
  ...(f.only && out.unknown ? { unknownOut: out.unknown } : {}),
  ...(f.from != null ? { systemsFrom: f.from } : {}),
  ...(f.to != null ? { systemsTo: f.to } : {}),
  ...(out.size ? { sizeOut: out.size } : {}),
});

/** How often each species is logged (EDAstro's codex counts over every mass code), by lower-case name. */
let logCounts: Map<string, number> | null = null;
function logCountsByName(): Map<string, number> {
  if (logCounts) return logCounts;
  logCounts = new Map();
  for (const m of Object.values(BOXEL_BIO_RATES)) {
    for (const [k, n] of Object.entries(m.all.hits)) {
      if (!k.startsWith("sp:")) continue;
      const name = k.slice(3).toLowerCase();
      logCounts.set(name, (logCounts.get(name) ?? 0) + n);
    }
  }
  return logCounts;
}

let valueMemo: { species: readonly SpeciesEntry[]; prices: PriceIndex; values: number[] } | null = null;
export function genusValueTable(table: EvTable, deps: ExpeditionDeps): number[] {
  if (valueMemo?.species === deps.species && valueMemo.prices === deps.prices) return valueMemo.values;
  const counts = logCountsByName();
  const values = genusValues(
    table.genera,
    deps.species.map((e) => ({ genus: e.genus ?? "", name: e.displayName, price: lookupPrice(deps.prices, e.displayName, e.id) })),
    (name) => counts.get(name.toLowerCase()) ?? 0,
  );
  valueMemo = { species: deps.species, prices: deps.prices, values };
  return values;
}

export function clearGenusValues(): void {
  valueMemo = null;
}

/** A species' share of its genus by codex log counts (all mass codes), 0 when it has none logged. */
export function shareInGenus(entry: SpeciesEntry, species: readonly SpeciesEntry[]): number {
  const counts = logCountsByName();
  const g = genusKey(entry.genus ?? "");
  const total = species.filter((e) => genusKey(e.genus ?? "") === g).reduce((a, e) => a + (counts.get(e.displayName.toLowerCase()) ?? 0), 0);
  return total > 0 ? (counts.get(entry.displayName.toLowerCase()) ?? 0) / total : 0;
}

/**
 * A whole-galaxy hunt's recorded counts per index and codes (review R11): they reach everywhere, so they do not depend
 * on the ship's position, and the HUD's hunt line asks again on every jump. Only the distances are worked out again.
 */
const galaxyRecorded = new WeakMap<BioIndex, Map<string, Promise<RecordedCounter>>>();

/** Recorded systems per boxel near the field: the galaxy index, one sliced pass. */
export async function recordedNear(index: BioIndex | null, from: Xyz, radiusLy: number, codes: readonly MassCode[]): Promise<RecordedCounter> {
  if (index && radiusLy >= GALAXY_REACH_LY) {
    let byCodes = galaxyRecorded.get(index);
    if (!byCodes) galaxyRecorded.set(index, (byCodes = new Map()));
    const key = codes.join("");
    let counted = byCodes.get(key);
    if (!counted) {
      // Counted round the galaxy's middle: with this reach every point is in, wherever the ship is.
      counted = countRecorded(index, { x: 0, y: 0, z: 25_000 }, radiusLy, codes);
      byCodes.set(key, counted);
      counted.catch(() => byCodes!.delete(key));
    }
    return counted;
  }
  return countRecorded(index, from, radiusLy, codes);
}

async function countRecorded(index: BioIndex | null, from: Xyz, radiusLy: number, codes: readonly MassCode[]): Promise<RecordedCounter> {
  const counter = new RecordedCounter(from, radiusLy, codes);
  if (!index || !codes.length) return counter;
  const n = index.systemCount;
  const codeAt = index.massCodeAt?.bind(index);
  const each = (i: number, x: number, y: number, z: number) => counter.add(x, y, z, codeAt ? MASS_CODE_LETTERS[codeAt(i)] : null);
  function* pass(): Generator<void, void> {
    if (!index!.forEachPointIn) {
      index!.forEachPoint(each);
      return;
    }
    for (let from0 = 0; from0 < n; from0 += SLICE) {
      index!.forEachPointIn(from0, Math.min(n, from0 + SLICE), each);
      yield;
    }
  }
  await runSliced(pass());
  return counter;
}

export function dtoOf(
  b: ExpeditionBoxel,
  region: string | null,
  s: ReturnType<typeof boxelEV>,
  recorded: number,
  jumpRangeLy: number,
  visited = 0,
  /** On a route: the extra distance of going by the boxel, which is what the jumps to reach it cost. */
  detourLy?: number,
  proof?: BoxelProof,
): ExpeditionBoxelDTO {
  const per = evPerJump(s, detourLy ?? b.distanceLy, jumpRangeLy);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    key: boxelKey(b),
    code: b.code,
    name: b.name,
    mixed: b.mixed,
    center: { x: r1(b.center.x), y: r1(b.center.y), z: r1(b.center.z) },
    cubeLy: b.cubeLy,
    distanceLy: Math.round(b.distanceLy),
    ...(b.here ? { here: true as const } : {}),
    region,
    systems: Math.round(s.systems),
    ...(proof?.known ? { proven: { systems: proof.least, known: proof.known } } : {}),
    pBio: Math.round(s.pBio * 10000) / 10000,
    recorded,
    visited,
    ...(s.barren > 0 ? { barren: s.barren } : {}),
    ev: Math.round(s.ev),
    jumps: per.jumps,
    evPerJump: Math.round(per.evPerJump),
    topGenera: s.topGenera.map((g) => ({ genus: g.genus, share: Math.round(g.share * 100) / 100 })),
  };
}

/**
 * Recorded systems in these boxels only, wherever they lie (a search by name or helium lists boxels far apart, and
 * counting every boxel of the smaller mass codes over the galaxy would keep a million counts).
 */
export async function recordedInBoxels(
  index: BioIndex | null,
  boxels: readonly ExpeditionBoxel[],
): Promise<{ countIn: (b: Pick<ExpeditionBoxel, "code" | "center">) => number }> {
  const byCode = new Map<MassCode, { size: number; counts: Map<number, number>; near: Uint8Array }>();
  const o = SECTOR_ORIGIN;
  for (const b of boxels) {
    let c = byCode.get(b.code);
    if (!c) byCode.set(b.code, (c = { size: boxelCubeLy(b.code), counts: new Map(), near: new Uint8Array(NEAR_SLOTS) }));
    c.counts.set(gridIdOf(b), 0);
    c.near[slotOf(Math.floor((b.center.x - o.x) / c.size), Math.floor((b.center.y - o.y) / c.size), Math.floor((b.center.z - o.z) / c.size))] = 1;
  }
  if (index && boxels.length) {
    const all = [...byCode.values()];
    // By mass code index, so a point asks its own code's boxels only; a point without one asks them all.
    const own = MASS_CODE_LETTERS.map((l) => (byCode.has(l) ? [byCode.get(l)!] : []));
    const each = (i: number, x: number, y: number, z: number): void => {
      for (const c of index.massCodeAt ? own[index.massCodeAt(i)]! : all) {
        const gx = Math.floor((x - o.x) / c.size);
        const gy = Math.floor((y - o.y) / c.size);
        const gz = Math.floor((z - o.z) / c.size);
        if (c.near[slotOf(gx, gy, gz)] === 0) continue;
        const k = gridIdAtPlace(gx, gy, gz);
        const had = c.counts.get(k);
        if (had != null) c.counts.set(k, had + 1);
      }
    };
    await runSliced(
      (function* (): Generator<void, void> {
        if (!index.forEachPointIn) return void index.forEachPoint(each);
        for (let from = 0; from < index.systemCount; from += SLICE) {
          index.forEachPointIn(from, Math.min(index.systemCount, from + SLICE), each);
          yield;
        }
      })(),
    );
  }
  return { countIn: (b) => byCode.get(b.code)?.counts.get(gridIdOf(b)) ?? 0 };
}

/** Nearly every one of the 5.4 million points is in none of the boxels: a small table says so before the map is asked. */
const NEAR_SLOTS = 65_536;
const slotOf = (gx: number, gy: number, gz: number): number => (Math.imul(gx, 73_856_093) ^ Math.imul(gy, 19_349_663) ^ Math.imul(gz, 83_492_791)) & (NEAR_SLOTS - 1);
