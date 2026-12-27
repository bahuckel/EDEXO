import { describe, expect, it } from "vitest";
import { computeExoPayoutRangeFromMatches, payoutCandidates, resolveOrganicSlotCount } from "../src/server/exoPayoutRange.js";
import type { PriceIndex } from "../src/server/priceList.js";
import type { BodyExoState, SpeciesDatabase, SpeciesEntry, SpeciesMatch } from "../src/shared/types.js";

function body(over: Partial<BodyExoState>): BodyExoState {
  return {
    key: "1:2",
    bodyName: "Test 1 a",
    bodyId: 2,
    systemAddress: 1,
    starSystem: "Test",
    biologicalSignals: null,
    genusHints: null,
    dssComplete: false,
    scan: null,
    organicGenusLocks: [],
    confirmedVariants: [],
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function match(id: string, displayName: string, genus = displayName): Pick<SpeciesMatch, "entry"> {
  return { entry: { id, displayName, genus } as SpeciesEntry };
}

/** Prices are keyed by lowercased display name; see priceList.normKey. */
const prices: PriceIndex = new Map([
  ["cheap one", 1_000_000],
  ["middle one", 2_000_000],
  ["dear one", 5_000_000],
]);

const all = [match("a", "Cheap one"), match("b", "Middle one"), match("c", "Dear one")];

describe("resolveOrganicSlotCount", () => {
  it("prefers the FSS/DSS biological signal count", () => {
    expect(resolveOrganicSlotCount(body({ biologicalSignals: 3, genusHints: [] }))).toEqual({
      count: 3,
      source: "bio_signals",
    });
  });

  it("falls back to the DSS genus list when there is no signal count", () => {
    const hints = [
      { Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium" },
      { Genus: "$Codex_Ent_Stratum_Genus_Name;", Genus_Localised: "Stratum" },
    ];
    expect(resolveOrganicSlotCount(body({ genusHints: hints }))).toEqual({
      count: 2,
      source: "genus_hints",
    });
  });

  it("reports none when the journal knows of no organics", () => {
    expect(resolveOrganicSlotCount(body({}))).toEqual({ count: 0, source: "none" });
    expect(resolveOrganicSlotCount(body({ biologicalSignals: 0 }))).toEqual({ count: 0, source: "none" });
  });
});

describe("computeExoPayoutRangeFromMatches", () => {
  it("takes the k cheapest for min and the k priciest for max", () => {
    const r = computeExoPayoutRangeFromMatches(all, prices, 2, "bio_signals", 1, false, false);
    expect(r).not.toBeNull();
    expect(r!.minCr).toBe(3_000_000); // 1M + 2M
    expect(r!.maxCr).toBe(7_000_000); // 5M + 2M
    expect(r!.minTotalSpecies.map((s) => s.displayName)).toEqual(["Cheap one", "Middle one"]);
    expect(r!.maxTotalSpecies.map((s) => s.displayName)).toEqual(["Dear one", "Middle one"]);
    expect(r!.pricedCandidateCount).toBe(3);
    expect(r!.incomplete).toBe(false);
  });

  it("applies the first-footfall 5× multiplier to every line and the totals", () => {
    const r = computeExoPayoutRangeFromMatches(all, prices, 1, "bio_signals", 5, false, true)!;
    expect(r.minCr).toBe(5_000_000);
    expect(r.maxCr).toBe(25_000_000);
    expect(r.minTotalSpecies[0]!.listCredits).toBe(1_000_000);
    expect(r.minTotalSpecies[0]!.payoutCredits).toBe(5_000_000);
    expect(r.mult).toBe(5);
    expect(r.commanderFirstFootfall).toBe(true);
  });

  it("flags the range incomplete when there are fewer priced candidates than slots", () => {
    const r = computeExoPayoutRangeFromMatches(all, prices, 5, "bio_signals", 1, null, false)!;
    expect(r.incomplete).toBe(true);
    expect(r.slotCount).toBe(5);
    expect(r.minTotalSpecies).toHaveLength(3);
    expect(r.minCr).toBe(8_000_000);
    expect(r.maxCr).toBe(8_000_000);
  });

  it("ignores species with no price and de-duplicates by species id", () => {
    const withNoise = [...all, match("d", "Not in the price list"), match("a", "Cheap one")];
    const r = computeExoPayoutRangeFromMatches(withNoise, prices, 3, "genus_hints", 1, false, false)!;
    expect(r.pricedCandidateCount).toBe(3);
    expect(r.slotSource).toBe("genus_hints");
  });

  it("returns null when there is nothing to sell", () => {
    expect(computeExoPayoutRangeFromMatches(all, prices, 0, "bio_signals", 1, false, false)).toBeNull();
    expect(
      computeExoPayoutRangeFromMatches([match("z", "Unknown")], prices, 2, "bio_signals", 1, false, false),
    ).toBeNull();
  });

  it("passes the journal's footfall flag through untouched, including unknown", () => {
    const unknown = computeExoPayoutRangeFromMatches(all, prices, 1, "bio_signals", 1, null, false)!;
    expect(unknown.journalWasFootfalled).toBeNull();
    const footfalled = computeExoPayoutRangeFromMatches(all, prices, 1, "bio_signals", 1, true, false)!;
    expect(footfalled.journalWasFootfalled).toBe(true);
  });
});

describe("a species found on the body", () => {
  const list: PriceIndex = new Map([["known", 10e6], ["one", 1e6], ["two", 2e6], ["eighteen", 18e6], ["nineteen", 19e6]]);
  const rows = ["Known", "One", "Two", "Eighteen", "Nineteen"].map((n) => match(n.toLowerCase(), n));
  const range = (slots: number, found: string[], from = rows) =>
    computeExoPayoutRangeFromMatches(from, list, slots, "bio_signals", 1, null, false, undefined, undefined, new Set(found))!;

  it("is in both ends, and the signals left are filled from the others", () => {
    expect([range(2, ["known"]).minCr, range(2, ["known"]).maxCr]).toEqual([11e6, 29e6]);
    expect([range(1, ["known"]).minCr, range(1, ["known"]).maxCr]).toEqual([10e6, 10e6]);
    expect(range(2, ["known"]).incomplete).toBe(false);
    // Two found and one signal counted: neither is left out.
    expect(range(1, ["known", "one"]).minCr).toBe(11e6);
  });

  it("settles its genus, so another of that genus fills no signal", () => {
    const from = [match("known", "Known", "Bacterium"), match("nineteen", "Nineteen", "Bacterium"), match("one", "One", "Stratum")];
    expect(range(2, ["known"], from)).toMatchObject({ minCr: 11e6, maxCr: 11e6, incomplete: false });
  });

  it("holds its signal without a price, and the range says it is short", () => {
    const from = [match("unpriced", "Unpriced"), ...rows];
    expect(range(2, ["unpriced"], from)).toMatchObject({ minCr: 1e6, maxCr: 19e6, incomplete: true });
  });

  it("counts however unlikely it was called, and a neighbour moon's does not count as found", () => {
    const db = { species: [{ id: "a_x", genus: "Aleoida", genusDataDir: "aleoida", displayName: "Aleoida Xa" }] } as unknown as SpeciesDatabase;
    const lock = { genusLocalised: "Aleoida", genusSymbol: "", speciesLocalised: "Aleoida Xa", speciesSymbol: "", variantLocalised: "" };
    const cand = [
      { ...match("a_x", "Aleoida Xa", "Aleoida"), unlikely: true, sampledHere: true },
      { ...match("b", "B"), unlikely: true },
      match("c", "C"),
    ];
    const of = (l: object) => payoutCandidates(cand, body({ organicGenusLocks: [l as never] }), db);
    expect(of(lock).rows.map((r) => r.entry.id)).toEqual(["a_x", "c"]);
    expect([...of(lock).found]).toEqual(["a_x"]);
    expect([...of({ ...lock, fromSibling: true }).found]).toEqual([]);
  });
});

describe("one species per genus", () => {
  /**
   * A body grows at most one species of each genus, so the signal count is a *genus* count.
   *
   * Pro Eurl ML-P b47-2 B 7: one biological signal, three Bacterium candidates, and the range
   * treated them as three things that could all be down there at once.
   */
  const bacteria = [
    match("b1", "Cheap one", "Bacterium"),
    match("b2", "Middle one", "Bacterium"),
    match("b3", "Dear one", "Bacterium"),
  ];

  it("never sums two species of the same genus", () => {
    const r = computeExoPayoutRangeFromMatches(bacteria, prices, 3, "bio_signals", 1, null, false);
    // Three slots, three candidates — but one genus, so one plant.
    expect(r?.maxCr).toBe(5_000_000);
    expect(r?.minCr).toBe(1_000_000);
    expect(r?.maxTotalSpecies).toHaveLength(1);
  });

  it("says the list is short of genera, not short of species", () => {
    const r = computeExoPayoutRangeFromMatches(bacteria, prices, 2, "bio_signals", 1, null, false);
    // Two signals means two genera; three Bacterium cover one of them.
    expect(r?.incomplete).toBe(true);
  });

  it("still adds up across different genera", () => {
    const mixed = [match("b1", "Cheap one", "Bacterium"), match("s1", "Dear one", "Stratum")];
    const r = computeExoPayoutRangeFromMatches(mixed, prices, 2, "bio_signals", 1, null, false);
    expect(r?.maxCr).toBe(6_000_000);
    expect(r?.incomplete).toBe(false);
  });

  it("takes each genus's own best and worst for the two ends", () => {
    const mixed = [
      match("b1", "Cheap one", "Bacterium"),
      match("b2", "Dear one", "Bacterium"),
      match("s1", "Middle one", "Stratum"),
    ];
    const r = computeExoPayoutRangeFromMatches(mixed, prices, 2, "bio_signals", 1, null, false);
    // Ceiling: dearest Bacterium + Stratum. Floor: cheapest Bacterium + the same Stratum.
    expect(r?.maxCr).toBe(7_000_000);
    expect(r?.minCr).toBe(3_000_000);
  });
});
