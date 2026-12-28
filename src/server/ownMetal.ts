/**
 * His own fully scanned systems behind the metallicity panel's table (owner 2026-12-05: "can we include those + all
 * systems from the user's journal log that are fully scanned with that mass code"; plan-1.4.5 §1d). Each
 * system he scanned whole (every body the discovery scan counted) goes into its mass code's band, the band its boxel's
 * metallicity reads (the file, else his own arrival-star or gas giant scans there).
 *
 * Cheap on the request: his systems grouped by boxel once a pass, each boxel's own reading remembered until he visits
 * more of its systems. The first pass after a start reads them all, so a request waits for it in slices (ownMetalReady).
 *
 * Only systems he visited outside the EDDN year the shipped table was measured on (2025-10-08 to 2026-10-28): he
 * uploads to EDDN, so his systems of that year are in the table already and would count twice.
 */
import type { GameStateStore } from "./gameState.js";
import { parseBoxel } from "../shared/boxel.js";
import { boxelFrame } from "../shared/stellarPlacement.js";
import { fileMetalOf, gasGiantMetalOf, HELIUM_METAL_CODES, loadMetalTable, scansMetalFactor } from "./boxelMetal.js";
import { boxelArrivalScans } from "./boxelStars.js";
import { arrivalStarScan, heliumIn, scannedBodiesIn, type ScannedBodies } from "./systemScanFacts.js";
import { heliumRowOf, metalRowOf, type BoxelMetal } from "../shared/metallicity.js";
import type { MetalRow } from "../shared/metallicityTable.js";
import { runSliced, runSync } from "./sliced.js";

/** The EDDN year the shipped table counts (metal_table_build.py): his visits inside it are in the table already. */
export const TABLE_YEAR = { from: "2025-10-08", to: "2026-10-29" } as const;

/** His fully scanned systems of one mass code and band, summed. */
export interface OwnMetalSums {
  systems: number;
  withPlanets: number;
  bodiesWith: number;
  bodiesWithout: number;
  gasGiant: number;
  heliumRich: number;
}

const empty = (): OwnMetalSums => ({ systems: 0, withPlanets: 0, bodiesWith: 0, bodiesWithout: 0, gasGiant: 0, heliumRich: 0 });

/** One system he scanned whole: its bodies as the table counts them. */
export interface OwnMetalSystem {
  bodies: number;
  planets: number;
  gasGiant: boolean;
  heliumRich: boolean;
}

/** What one system he visited counts as, or null: not scanned whole, or no discovery scan. */
export function ownScannedWhole(honk: number | null, seen: ScannedBodies): OwnMetalSystem | null {
  if (honk == null || honk <= 0 || seen.scanned < honk) return null;
  return { bodies: honk, planets: seen.planets, gasGiant: seen.gasGiant, heliumRich: seen.heliumRich };
}

export function addOwn(sums: OwnMetalSums, s: OwnMetalSystem): void {
  sums.systems++;
  if (s.planets > 0) {
    sums.withPlanets++;
    sums.bodiesWith += s.bodies;
  } else sums.bodiesWithout += s.bodies;
  if (s.gasGiant) {
    sums.gasGiant++;
    if (s.heliumRich) sums.heliumRich++;
  }
}

/** A table row with his systems added: counts summed, shares and means re-weighted. */
export function withOwn(row: MetalRow, own: OwnMetalSums | undefined): MetalRow {
  if (!own?.systems) return row;
  const [n0, share0, with0, without0, gg0, he0] = row;
  const withN0 = n0 * share0;
  const withoutN0 = n0 - withN0;
  const ggN0 = n0 * gg0;
  const n = n0 + own.systems;
  const withN = withN0 + own.withPlanets;
  const withoutN = withoutN0 + (own.systems - own.withPlanets);
  const ggN = ggN0 + own.gasGiant;
  const r = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
  return [
    n,
    r(withN / n, 4),
    r(withN ? (withN0 * with0 + own.bodiesWith) / withN : with0, 2),
    r(withoutN ? (withoutN0 * without0 + own.bodiesWithout) / withoutN : without0, 2),
    r(ggN / n, 4),
    r(ggN ? (ggN0 * he0 + own.heliumRich) / ggN : he0, 4),
  ];
}

const outsideTableYear = (iso: string | undefined): boolean =>
  !iso || iso.slice(0, 10) < TABLE_YEAR.from || iso.slice(0, 10) >= TABLE_YEAR.to;

let cache: { key: string; sums: Map<string, OwnMetalSums> } | null = null;
/** His own reading per boxel, kept while he has visited the same number of its systems. */
const mineMemo = new Map<string, { history: number; visits: number; metal: BoxelMetal | null }>();

/** Counts {@link clearOwnMetalSums}: a pass under way then is not kept as the new one. */
let clears = 0;

/** Moves whenever the sums could: he has visited more systems, honked more, sold or finished one. */
function sumsKey(store: GameStateStore, root: string): string {
  // A sale moves scans from live to sold (soldExplorationBySystem); a system finished adds to the complete set.
  return `${root}|${clears}|${store.historyRevision}|${store.visitedSystems.size}|${store.honkBodyCountBySystem.size}|${store.soldExplorationBySystem.size}|${store.fssAllBodiesCompleteSystems.size}`;
}

/** One pass over his systems, pausing after each. */
function* sumSteps(store: GameStateStore, root: string): Generator<void, Map<string, OwnMetalSums>> {
  const sums = new Map<string, OwnMetalSums>();
  const factors = loadMetalTable(root);
  const helium = loadMetalTable(root, "boxel-metal-he.bin");
  // His systems by boxel, once.
  const visited = [...store.visitedSystems.entries()];
  const byBoxel = new Map<string, [number, string][]>();
  for (const [a, sys] of visited) {
    const pb = parseBoxel(sys);
    if (!pb) continue;
    let list = byBoxel.get(pb.prefix);
    if (!list) byBoxel.set(pb.prefix, (list = []));
    list.push([a, sys]);
  }
  for (const [addr, name] of visited) {
    yield;
    if (!outsideTableYear(store.systemVisitedAt.get(addr))) continue;
    const b = parseBoxel(name);
    if (!b) continue;
    const whole = ownScannedWhole(store.systemBodyCount(addr), scannedBodiesIn(store, addr));
    if (!whole) continue;
    const frame = Number.isSafeInteger(addr) ? boxelFrame(addr) : null;
    if (!frame || frame.code !== b.massCode) continue;
    const mc = "abcdefgh".indexOf(frame.code);
    const heliumCode = HELIUM_METAL_CODES.includes(frame.code);
    let metal = fileMetalOf(heliumCode ? helium : factors, mc, Number(frame.base));
    if (!metal) {
      const mates = byBoxel.get(b.prefix) ?? [];
      const had = mineMemo.get(b.prefix);
      if (had && had.history === store.historyRevision && had.visits === mates.length) metal = had.metal;
      else {
        let mine: BoxelMetal | null = null;
        if (heliumCode) {
          const he: number[] = [];
          for (const [a] of mates) {
            const h = heliumIn(store, a);
            if (h != null) he.push(h);
          }
          mine = gasGiantMetalOf(he);
        } else {
          const scans = boxelArrivalScans(b.prefix, mates, (a) => arrivalStarScan(store, a));
          const f = scansMetalFactor(b.prefix, Math.max(b.index ?? 0, ...scans.keys()), null, scans);
          mine = f?.factor != null && f.witnesses > 0 ? { factor: f.factor, witnesses: f.witnesses, from: "scan" } : null;
        }
        mineMemo.set(b.prefix, { history: store.historyRevision, visits: mates.length, metal: mine });
        metal = mine;
      }
    }
    if (!metal) continue;
    const band = heliumCode ? heliumRowOf(frame.code, metal.factor)?.band : metalRowOf(frame.code, metal.factor)?.band;
    if (band == null) continue;
    for (const k of [`${frame.code}|${band}`, `${frame.code}|all`]) {
      let s = sums.get(k);
      if (!s) sums.set(k, (s = empty()));
      addOwn(s, whole);
    }
  }
  return sums;
}

/**
 * His fully scanned systems by `${code}|${band}` and `${code}|all` (the band in the table's own edges: the factor's for
 * b to e, helium's for a, f, g, h). Worked out again only when he has visited more systems or honked more.
 */
export function ownMetalSums(store: GameStateStore, root: string): Map<string, OwnMetalSums> {
  const key = sumsKey(store, root);
  if (cache?.key !== key) cache = { key, sums: runSync(sumSteps(store, root)) };
  return cache.sums;
}

let reading: Promise<void> | null = null;

/** Resolves once {@link ownMetalSums} answers at once: a pass that is needed first runs in slices, one at a time. */
export async function ownMetalReady(store: GameStateStore, root: string): Promise<void> {
  while (reading) await reading;
  const key = sumsKey(store, root);
  if (cache?.key === key) return;
  reading = runSliced(sumSteps(store, root))
    .then((sums) => void (cache = { key, sums }))
    .finally(() => (reading = null));
  await reading;
}

export function clearOwnMetalSums(): void {
  clears++;
  cache = null;
  mineMemo.clear();
}
