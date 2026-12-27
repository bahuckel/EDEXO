import type { BodyExoState, ExoPayoutRangeDTO, SpeciesDatabase, SpeciesMatch } from "../shared/types.js";
import { isListed } from "../shared/exoFilter.js";
import {
  UNOBSERVED,
  observationAgeLabel,
  predatesExobiology,
  rungEvidence,
  targetRung,
  type ObservedFlag,
} from "../shared/observedFlag.js";
import { SEVERAL_KINDS } from "../shared/severalKinds.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { lookupPriceStrict, type PriceIndex } from "./priceList.js";

export type ExoPayoutSlotSource = "bio_signals" | "genus_hints" | "none";

/** Slot count for range math: FSS/DSS biological signal count, or DSS genus-list length fallback. */
export function resolveOrganicSlotCount(b: BodyExoState): { count: number; source: ExoPayoutSlotSource } {
  const sig = b.biologicalSignals;
  if (sig != null && sig > 0) return { count: sig, source: "bio_signals" };
  const gh = b.genusHints?.length ?? 0;
  if (gh > 0) return { count: gh, source: "genus_hints" };
  return { count: 0, source: "none" };
}

/**
 * What the range is counted from: the rows listed as candidates, a sampled one among them however unlikely it was
 * called, and which of them were found on this very body.
 */
export function payoutCandidates<T extends Pick<SpeciesMatch, "entry" | "unlikely" | "sampledHere">>(
  matches: T[],
  b: BodyExoState,
  db: SpeciesDatabase,
): { rows: T[]; found: ReadonlySet<string> } {
  return { rows: matches.filter(isListed), found: new Set(collectOwnOrganicLockSpeciesIds(b.organicGenusLocks, db)) };
}

type PricedSpecies = { id: string; displayName: string; genus: string | undefined; dir: string | undefined; base: number };

/** A row with no genus is its own genus: degrade to per-species, never merge two unrelated ones. */
const genusKey = (it: { id: string; genus: string | undefined }) => (it.genus ?? "").trim().toLowerCase() || it.id;

/**
 * The cheapest and the priciest species of each genus: the range counts one of each.
 *
 * The game places one species per genus per body, and the biological signal count *is* the genus count
 * (Anemones and Brain Trees aside: {@link furtherKinds}). Summing the two priciest candidates when both
 * are Bacterium therefore prices a body that cannot exist. Reported from a body with
 * one signal, three Bacterium candidates, and the map lit it up as though all three were down there.
 *
 * So each genus contributes one entry to each end of the range — its own cheapest to the floor, its
 * own priciest to the ceiling — and the slot count then picks between *genera*.
 */
function pricedByGenus(items: PricedSpecies[]): { cheapest: PricedSpecies[]; priciest: PricedSpecies[] } {
  const lo = new Map<string, PricedSpecies>();
  const hi = new Map<string, PricedSpecies>();
  for (const it of items) {
    const g = genusKey(it);
    const l = lo.get(g);
    if (!l || it.base < l.base || (it.base === l.base && it.id.localeCompare(l.id) < 0)) lo.set(g, it);
    const h = hi.get(g);
    if (!h || it.base > h.base || (it.base === h.base && it.id.localeCompare(h.id) < 0)) hi.set(g, it);
  }
  const byPrice = (a: PricedSpecies, b: PricedSpecies) => a.base - b.base || a.id.localeCompare(b.id);
  return { cheapest: [...lo.values()].sort(byPrice), priciest: [...hi.values()].sort(byPrice) };
}

/**
 * What the range leaves out: further kinds of a genus of which one body can grow several under one signal. Not in the
 * totals, because no journal seen yet shows two of them sold from one body.
 */
function furtherKinds(items: PricedSpecies[]): NonNullable<ExoPayoutRangeDTO["furtherKinds"]> {
  return [...SEVERAL_KINDS].flatMap(([dir, plant]) => {
    const kinds = items.filter((it) => it.dir === dir).map((it) => Math.round(it.base));
    return kinds.length > 1 ? [{ plant, minListCredits: Math.min(...kinds), maxListCredits: Math.max(...kinds) }] : [];
  });
}

/**
 * Total CR if you eventually sell `slotCount` species from this candidate list: sum of the `slotCount` cheapest
 * (min) and `slotCount` priciest (max) list prices, each × `mult`, **one species per genus**. Uses strict
 * price-list lookup. A species `found` on the body is in both ends, and the signals left are filled from other genera.
 */
export function computeExoPayoutRangeFromMatches(
  // Only `entry` is read, and prices are looked up here — so callers can pass matcher output that
  // has not been decorated with photo/price fields yet.
  matches: Pick<SpeciesMatch, "entry">[],
  prices: PriceIndex,
  slotCount: number,
  slotSource: "bio_signals" | "genus_hints",
  mult: 1 | 5,
  journalWasFootfalled: boolean | null,
  commanderFirstFootfall: boolean,
  /**
   * Phase 3 provenance. Defaulted so the many callers that do not have it yet — tests, the fixture
   * generator — keep compiling and simply report `unknown`, which is the honest state for them.
   */
  footfallFlag: ObservedFlag = UNOBSERVED,
  mappedFlag: ObservedFlag = UNOBSERVED,
  found: ReadonlySet<string> = new Set(),
): ExoPayoutRangeDTO | null {
  if (slotCount <= 0) return null;
  const byId = new Map<string, PricedSpecies>();
  /** The genera found here, and those of them with a price. */
  const foundGenera = new Set<string>();
  const foundPriced = new Set<string>();
  for (const m of matches) {
    if (found.has(m.entry.id)) foundGenera.add(genusKey(m.entry));
    const p = lookupPriceStrict(prices, m.entry.displayName, m.entry.id);
    if (p == null || !Number.isFinite(p) || p < 0) continue;
    if (!byId.has(m.entry.id)) {
      byId.set(m.entry.id, {
        id: m.entry.id,
        displayName: m.entry.displayName,
        genus: m.entry.genus,
        dir: m.entry.genusDataDir,
        base: p,
      });
      if (found.has(m.entry.id)) foundPriced.add(genusKey(m.entry));
    }
  }
  const items = [...byId.values()].sort((a, b) => a.base - b.base || a.id.localeCompare(b.id));
  if (items.length === 0) return null;

  // Slots are genera, not species: one Bacterium fills the Bacterium slot however many we listed.
  // The found ones are certain and come first; one without a price holds its slot all the same.
  const known = pricedByGenus(items.filter((it) => found.has(it.id)));
  const rest = pricedByGenus(items.filter((it) => !foundGenera.has(genusKey(it))));
  const open = Math.min(Math.max(0, slotCount - foundGenera.size), rest.cheapest.length);
  const minPick = [...known.cheapest, ...rest.cheapest.slice(0, open)].sort((a, b) => a.base - b.base);
  const maxPick = [...known.priciest, ...rest.priciest.slice(rest.priciest.length - open)].sort((a, b) => b.base - a.base);
  if (!minPick.length) return null;

  const toLine = (x: PricedSpecies) => {
    const listCredits = Math.round(x.base);
    const payoutCredits = Math.round(x.base * mult);
    return { id: x.id, displayName: x.displayName, listCredits, payoutCredits };
  };

  const further = furtherKinds(items);
  const minTotalSpecies = minPick.map(toLine);
  const maxTotalSpecies = maxPick.map(toLine);

  const rung = targetRung(footfallFlag, mappedFlag);
  const minCr = minTotalSpecies.reduce((s, r) => s + r.payoutCredits, 0);
  const maxCr = maxTotalSpecies.reduce((s, r) => s + r.payoutCredits, 0);

  return {
    minCr,
    maxCr,
    slotCount,
    slotSource,
    pricedCandidateCount: items.length,
    mult,
    commanderFirstFootfall,
    journalWasFootfalled,
    footfallSeenLabel: observationAgeLabel(footfallFlag),
    wasMapped: mappedFlag.value,
    mappedSeenLabel: observationAgeLabel(mappedFlag),
    targetRung: rung,
    rungSeenLabel: observationAgeLabel(rungEvidence(rung, footfallFlag, mappedFlag)),
    mappedPredatesExobiology: predatesExobiology(mappedFlag),
    // Short of genera, not short of species: three Bacterium do not cover two signals.
    incomplete: slotCount > minPick.length || foundGenera.size > foundPriced.size,
    minTotalSpecies,
    maxTotalSpecies,
    ...(further.length ? { furtherKinds: further } : {}),
  };
}
