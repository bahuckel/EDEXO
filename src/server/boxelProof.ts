/**
 * What proves that a boxel of the map's grid exists, and how many systems it holds at least. A boxel exists once one of
 * its systems is known; they are numbered from 0 without a hole, so one whose number 47 is known holds at least 48.
 *
 * Known from EDEXO-API (knownBoxels.ts), the boxel's own look-up, his journals, his plotted routes, and the files EDEXO
 * comes with: the galaxy index, the systems flown without biology, the h boxels' numbers. Where EDEXO-API was not asked
 * (yet), a boxel the metallicity files have read counts as well: each of its readings is of a system there.
 */
import { barrenNumbersIn, loadBarrenTable } from "./boxelBarren.js";
import { fileMetalOf, loadMetalTable } from "./boxelMetal.js";
import { gridIdOf, systemPrefixOf, type ExpeditionBoxel } from "./expedition.js";
import { lookupSystems, type huntLookupFor } from "./galaxyHuntLookups.js";
import type { GameStateStore } from "./gameState.js";
import { hFileKnown, serialBoxelSize } from "./huntStarPredictor.js";
import { boxelAddress, type KnownBoxels, type KnownIn } from "./knownBoxels.js";
import { plottedRevision, plottedSystems } from "./navRouteLog.js";
import { boxelOfAddress, ownBoxels } from "./ownBoxels.js";
import { MASS_CODE_LETTERS } from "../shared/boxelAdvice.js";

export interface BoxelProof {
  /** Systems known there, by the source that knows the most; 0: nobody is known to have found one. */
  known: number;
  /** It holds at least so many. */
  least: number;
  /** Its size by the serial estimate, from 5 known numbers up (huntStarPredictor.ts); null: the tables decide. */
  size: number | null;
  /** Of `known`, the ones EDEXO-API has. */
  api: number;
}

let plotted: { revision: number; boxels: Map<number, KnownIn> } | null = null;

/** The boxels his plotted routes go through: the game names real systems only. */
function plottedBoxels(): ReadonlyMap<number, KnownIn> {
  const revision = plottedRevision();
  if (plotted?.revision === revision) return plotted.boxels;
  const boxels = new Map<number, KnownIn>();
  for (const s of plottedSystems()) {
    const at = boxelOfAddress(s.address);
    if (!at) continue;
    const had = boxels.get(at.base);
    if (had) {
      had.count++;
      if (at.n > had.top) had.top = at.n;
    } else boxels.set(at.base, { count: 1, top: at.n });
  }
  plotted = { revision, boxels };
  return boxels;
}

/** The reader for one search: what its sources hold is looked up once. */
export function boxelProofs(
  q: {
    root: string;
    store?: GameStateStore | null;
    /** Ask the metallicity files too: only worth it for a search that leaves out what nobody knows. */
    files?: boolean;
  },
  kept: KnownBoxels,
): (b: ExpeditionBoxel, look: ReturnType<typeof huntLookupFor>, counted: { recorded: number; visited: number; barren: number }) => BoxelProof {
  const routes = plottedBoxels();
  const own = q.store ? ownBoxels(q.store) : null;
  const barrenTable = loadBarrenTable(q.root);
  return (b, look, { recorded, visited, barren }) => {
    const address = boxelAddress(b);
    const api = kept.of(b);
    // Numbers known one by one: a look-up's, and the h boxels' file's.
    const numbers = new Set<number>();
    if (look) for (const n of Object.keys(lookupSystems(look))) if (/^\d+$/.test(n)) numbers.add(Number(n));
    if (b.code === "h" && b.name) for (const n of hFileKnown(q.root, systemPrefixOf(b.name))?.known ?? []) numbers.add(n);
    let top = api?.top ?? -1;
    for (const n of numbers) if (n > top) top = n;
    const counted5 = Math.max(numbers.size, api?.count ?? 0);
    const size = serialBoxelSize(top, counted5);
    const route = routes.get(address);
    if (route && route.top > top) top = route.top;
    const flown = own?.get(address)?.systems;
    if (flown) for (const s of flown) if (s.n > top) top = s.n;
    if (barren > 0) top = Math.max(top, barrenNumbersIn(barrenTable, b.code, gridIdOf(b)).at(-1) ?? -1);
    let known = Math.max(counted5, route?.count ?? 0, flown?.length ?? 0, visited, recorded + barren);
    if (!known && q.files && api === undefined && readInFiles(q.root, b, address)) known = 1;
    return { known, least: Math.max(top + 1, known), size: size == null ? null : Math.max(size, top + 1), api: api?.count ?? 0 };
  };
}

function readInFiles(root: string, b: ExpeditionBoxel, address: number): boolean {
  const mc = MASS_CODE_LETTERS.indexOf(b.code);
  return !!fileMetalOf(loadMetalTable(root), mc, address) || !!fileMetalOf(loadMetalTable(root, "boxel-metal-he.bin"), mc, address);
}
