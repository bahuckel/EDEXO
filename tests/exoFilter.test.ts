/**
 * The exobiology filter (owner, 2026-12-23; shared/exoFilter.ts): empty for everybody, it works on what is shown and
 * never on a chance, a plant he sampled here always stays, and the HUD's body line follows it.
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_EXO_FILTER,
  bodyBestPrice,
  exoFilterRules,
  exoFilterView,
  hiddenLeader,
  matchesFirst,
  parseExoFilter,
  type ExoFilter,
} from "../src/shared/exoFilter.js";
import { exoBodyLine } from "../src/shared/exoBodyLine.js";
import { chanceTone } from "../src/shared/chanceTone.js";
import { GameStateStore } from "../src/server/gameState.js";
import { slimBodyForHud } from "../src/server/wsChannels.js";
import type { BodyComputed, SpeciesMatch } from "../src/shared/types.js";

const f = (o: Partial<ExoFilter>): ExoFilter => ({ ...EMPTY_EXO_FILTER, ...o });
const row = (genus: string, species: string, priceCredits: number | null, chance?: number, more: Record<string, unknown> = {}) =>
  ({
    entry: { id: `${genus}_${species}`.toLowerCase(), displayName: `${genus} ${species}`, genus, genusDataDir: genus.toLowerCase() },
    reasons: [],
    priceCredits,
    presenceProbabilityPercent: chance,
    ...more,
  }) as unknown as SpeciesMatch;
const bacterium = row("Bacterium", "Aurasus", 1_000_000, 95);
const vesicula = row("Bacterium", "Vesicula", 2_000_000, 5);
const stratum = row("Stratum", "Tectonicas", 19_010_800, 40);
const radicoida = row("Radicoida", "Unica", 119_037, 3);
const body = (id: number, matches: SpeciesMatch[], more: Record<string, unknown> = {}, state: Record<string, unknown> = {}) =>
  ({
    state: { key: `1:${id}`, bodyId: id, bodyName: `Sys ${id}`, biologicalSignals: 1, organicGenusLocks: [], ...state },
    tabLabel: `A ${id}`,
    mergedScan: null,
    matches,
    ...more,
  }) as unknown as BodyComputed;
const free = { exoPayoutRange: { journalWasFootfalled: false, commanderFirstFootfall: false } };

describe("nothing set", () => {
  it("shows every species, the 100k Radicoida and Bacterium included", () => {
    const b = body(1, [bacterium, radicoida, stratum]);
    expect(exoFilterRules(EMPTY_EXO_FILTER)).toBe(0);
    expect(exoFilterView(b, EMPTY_EXO_FILTER)).toMatchObject({ shown: b.matches, hidden: [], match: true });
  });

  it("is what a new profile has, and what an old Bacterium switch becomes", () => {
    expect(new GameStateStore().exoFilter).toEqual(EMPTY_EXO_FILTER);
    for (const old of [undefined, null, false, "x", [], { includeBacteriumInSearch: false }]) expect(parseExoFilter(old)).toEqual(EMPTY_EXO_FILTER);
  });
});

describe("the species rules", () => {
  const b = body(1, [bacterium, vesicula, stratum]);
  it("hide by value and say what the likeliest hidden one is", () => {
    const v = exoFilterView(b, f({ minCredits: 1_500_000 }));
    expect(v.shown).toEqual([vesicula, stratum]);
    expect(v.match).toBe(true);
    expect(hiddenLeader(v)).toBe("Bacterium Aurasus 95 %");
  });
  it("leave every chance as it was", () => {
    const v = exoFilterView(b, f({ hiddenGenera: ["bacterium"] }));
    expect(v.shown.map((m) => m.presenceProbabilityPercent)).toEqual([40]);
    expect(b.matches.map((m) => m.presenceProbabilityPercent)).toEqual([95, 5, 40]);
  });
  it("hide one species, a chance, and never one without a known price", () => {
    expect(exoFilterView(b, f({ hiddenSpecies: ["stratum_tectonicas"] })).shown).toEqual([bacterium, vesicula]);
    expect(exoFilterView(b, f({ minChance: 10 })).shown).toEqual([bacterium, stratum]);
    const unpriced = row("Fungoida", "X", null, 50);
    expect(exoFilterView(body(2, [unpriced]), f({ minCredits: 5e6 })).shown).toEqual([unpriced]);
  });
  it("new for the codex: only those, or those as well", () => {
    const fresh = row("Bacterium", "Nebulus", 5_289_900, 20, { codexNew: true });
    const c = body(3, [fresh, bacterium, stratum]);
    expect(exoFilterView(c, f({ codex: "only" })).shown).toEqual([fresh]);
    expect(exoFilterView(c, f({ codex: "also", hiddenGenera: ["bacterium"] })).shown).toEqual([fresh, stratum]);
  });
  it("never hide what he sampled or scanned here", () => {
    const own = row("Bacterium", "Aurasus", 1_000_000, 95, { sampledHere: true });
    const v = exoFilterView(body(4, [own]), f({ minCredits: 5e6, hiddenGenera: ["bacterium"] }));
    expect(v).toMatchObject({ shown: [own], match: true });
  });
});

describe("each species rule at its limit, inside and past it", () => {
  const shows = (m: SpeciesMatch, o: Partial<ExoFilter>) => exoFilterView(body(1, [m]), f(o)).shown.length === 1;
  const tier = (t: string, region?: string) => ({
    entry: { ...stratum.entry, rarity: { tier: t } },
    ...(region ? { regionRarity: { found: true, tier: region } } : {}),
  });
  const spaced = (m: number | null) => ({ entry: { ...stratum.entry, genusMinSampleDistanceM: m } });
  const plant = (more: Record<string, unknown>) => row("Stratum", "Tectonicas", 19_010_800, 40, more);

  it.each<[string, SpeciesMatch, Partial<ExoFilter>, boolean]>([
    ["at the least value", stratum, { minCredits: 19_010_800 }, true],
    ["under the least value", stratum, { minCredits: 19_010_801 }, false],
    ["at the most value", stratum, { maxCredits: 19_010_800 }, true],
    ["over the most value", stratum, { maxCredits: 19_010_799 }, false],
    ["at the least chance", stratum, { minChance: 40 }, true],
    ["under the least chance", stratum, { minChance: 41 }, false],
    ["at the longest sample distance", plant(spaced(500)), { maxSampleDistanceM: 500 }, true],
    ["over the longest sample distance", plant(spaced(500)), { maxSampleDistanceM: 499 }, false],
    ["a sample distance not known", plant(spaced(null)), { maxSampleDistanceM: 1 }, true],
    ["a hidden rarity", plant(tier("rare")), { hiddenRarities: ["rare"] }, false],
    ["another rarity hidden", plant(tier("rare")), { hiddenRarities: ["common"] }, true],
    ["its rarity in this region comes first", plant(tier("common", "rare")), { hiddenRarities: ["common"] }, true],
    ["and hides it", plant(tier("common", "rare")), { hiddenRarities: ["rare"] }, false],
    ["no rarity known", stratum, { hiddenRarities: ["common", "rare"] }, true],
    ["new in this region", plant({ codexNew: true }), { codex: "only", codexKind: "region" }, true],
    ["new in this region, asked for his whole codex", plant({ codexNew: true }), { codex: "only", codexKind: "anywhere" }, false],
    ["new in his whole codex", plant({ notInCodex: true }), { codex: "only", codexKind: "anywhere" }, true],
    ["new in his whole codex, asked for a first by anybody", plant({ notInCodex: true }), { codex: "only", codexKind: "first" }, false],
    ["a first by anybody", plant({ codexFirst: true }), { codex: "only", codexKind: "first" }, true],
    ["a first by anybody, asked for this region", plant({ codexFirst: true }), { codex: "only", codexKind: "region" }, false],
  ])("%s", (_what, m, o, shown) => expect(shows(m, o)).toBe(shown));
});

describe("each body rule at its limit, inside and past it", () => {
  const G = 9.80665;
  const scan = (o: Record<string, unknown>) => ({ mergedScan: o });
  const foot = (walked: boolean | null, first = false) => ({ exoPayoutRange: { journalWasFootfalled: walked, commanderFirstFootfall: first } });
  const done = { genusHints: ["Stratum"], organicGenusLocks: [{ genusLocalised: "Stratum", speciesLocalised: "Stratum Tectonicas", analysed: true }] };

  it.each<[string, Record<string, unknown>, Record<string, unknown>, Partial<ExoFilter>, string | null]>([
    ["under the most gravity", scan({ SurfaceGravity: 0.5 * G }), {}, { maxGravityG: 0.51 }, null],
    ["over the most gravity", scan({ SurfaceGravity: 0.5 * G }), {}, { maxGravityG: 0.49 }, "gravity 0.50 g is over 0.49 g"],
    ["at the longest way", scan({ distanceFromArrivalLs: 1000 }), {}, { maxArrivalLs: 1000 }, null],
    ["a longer way", scan({ distanceFromArrivalLs: 1001 }), {}, { maxArrivalLs: 1000 }, "1,001 ls from arrival is over 1,000 ls"],
    ["at the least temperature", scan({ SurfaceTemperature: 180 }), {}, { minTempK: 180 }, null],
    ["colder", scan({ SurfaceTemperature: 179 }), {}, { minTempK: 180 }, "179 K is under 180 K"],
    ["at the most temperature", scan({ SurfaceTemperature: 180 }), {}, { maxTempK: 180 }, null],
    ["hotter", scan({ SurfaceTemperature: 181 }), {}, { maxTempK: 180 }, "181 K is over 180 K"],
    ["hotter by the estimate", { estimatedSurfaceTempK: { midK: 200 } }, {}, { maxTempK: 180 }, "200 K is over 180 K"],
    ["enough signals", {}, { biologicalSignals: 3 }, { minSignals: 3 }, null],
    ["too few signals", {}, { biologicalSignals: 2 }, { minSignals: 3 }, "2 biological signals are fewer than 3"],
    ["possible: not known", foot(null), {}, { footfall: "possible" }, null],
    ["free: not known", foot(null), {}, { footfall: "free" }, "nobody knows yet whether the first footfall is free"],
    ["free: nobody yet", foot(false), {}, { footfall: "free" }, null],
    ["not finished", {}, {}, { hideFinished: true }, null],
    ["finished", {}, done, { hideFinished: true }, "every signal here is analysed"],
    ["finished, but one more signal", {}, { ...done, biologicalSignals: 2 }, { hideFinished: true }, null],
  ])("%s", (_what, more, state, o, reason) => {
    const v = exoFilterView(body(1, [stratum], more, state), f(o));
    expect(v.bodyReason).toBe(reason);
    expect(v.match).toBe(reason === null);
    expect(v.shown).toEqual(reason === null ? [stratum] : []);
  });

  it("leaves out everything but his own finds, and a body he has started on stays", () => {
    const own = row("Bacterium", "Aurasus", 1_000_000, 95, { sampledHere: true });
    const far = body(1, [own, stratum], scan({ distanceFromArrivalLs: 5000 }));
    expect(exoFilterView(far, f({ maxArrivalLs: 1000 }))).toMatchObject({ shown: [own], hidden: [stratum], match: true });
  });

  it("a finished body has its mark in the HUD's line, and an unlikely row neither counts nor is named", () => {
    expect(exoBodyLine([body(1, [stratum], {}, done)], EMPTY_EXO_FILTER, [], null).bodies).toEqual([{ key: "1:1", label: "A 1", credits: 19_010_800, done: true }]);
    const unlikely = row("Stratum", "Tectonicas", 19_010_800, 1, { unlikely: true });
    const v = exoFilterView(body(2, [bacterium, unlikely]), f({ minCredits: 1_500_000 }));
    expect(v.match).toBe(false);
    expect(hiddenLeader(v)).toBe("Bacterium Aurasus 95 %");
    expect(exoFilterView(body(3, [stratum, row("Tussock", "X", 1_000_000, 99, { unlikely: true })]), f({ minCredits: 1_500_000 })).hidden).toEqual([]);
    expect(bodyBestPrice(body(4, [bacterium, unlikely]), EMPTY_EXO_FILTER).credits).toBe(1_000_000);
  });
});

describe("a body without a match", () => {
  const flt = f({ minCredits: 1_500_000 });
  it("goes behind the others, which keep their order", () => {
    const bodies = [body(1, [bacterium]), body(2, [stratum]), body(3, [radicoida]), body(4, [vesicula])];
    expect(matchesFirst(bodies, flt).map((b) => b.state.bodyId)).toEqual([2, 4, 1, 3]);
    expect(matchesFirst(bodies, EMPTY_EXO_FILTER)).toBe(bodies);
  });
  it("one with no candidates yet is not judged by the species rules", () => {
    expect(exoFilterView(body(5, []), flt).match).toBe(true);
  });
  it("the body rules give their reason; what is not known hides nothing", () => {
    const walked = body(6, [stratum], { exoPayoutRange: { journalWasFootfalled: true, commanderFirstFootfall: false } });
    expect(exoFilterView(walked, f({ footfall: "possible" }))).toMatchObject({ match: false, bodyReason: "somebody has landed here already" });
    expect(exoFilterView(body(7, [stratum]), f({ footfall: "possible", maxGravityG: 0.1, maxArrivalLs: 10 })).match).toBe(true);
  });
});

describe("the number on a tab", () => {
  it("is the dearest shown candidate, times five where nobody has landed, unless he took that tick out", () => {
    const b = body(1, [bacterium, stratum], free);
    expect(bodyBestPrice(b, EMPTY_EXO_FILTER)).toEqual({ credits: 95_054_000, x5: true });
    expect(bodyBestPrice(b, f({ hiddenGenera: ["stratum"] }))).toEqual({ credits: 5_000_000, x5: true });
    expect(bodyBestPrice(b, f({ footfallPrices: false }))).toEqual({ credits: 19_010_800, x5: false });
    expect(bodyBestPrice(body(2, [stratum]), EMPTY_EXO_FILTER)).toEqual({ credits: 19_010_800, x5: false });
  });
  it("the tick is on for everyone until it is taken out, and taking it out is kept", () => {
    expect(parseExoFilter({ minCredits: 1 }).footfallPrices).toBe(true);
    expect(parseExoFilter({ footfallPrices: false }).footfallPrices).toBe(false);
    expect(exoFilterRules(f({ footfallPrices: false }))).toBe(0);
  });
});

describe("the HUD's body line", () => {
  const bodies = [body(1, [bacterium]), body(2, [stratum]), body(3, [vesicula]), body(9, [], {}, { autoScanOnly: true })];
  it("lists the bodies in the app's tab order, one it has not heard of last, and no AutoScan-only one", () => {
    const l = exoBodyLine(bodies, EMPTY_EXO_FILTER, ["1:3", "1:1"], null);
    expect(l).toEqual({
      bodies: [
        { key: "1:3", label: "A 3", credits: 2_000_000 },
        { key: "1:1", label: "A 1", credits: 1_000_000 },
        { key: "1:2", label: "A 2", credits: 19_010_800 },
      ],
      leftOut: 0,
    });
  });
  it("leaves out and counts bodies without a match, but keeps the one on show", () => {
    const flt = f({ minCredits: 1_500_000 });
    expect(exoBodyLine(bodies, flt, [], null)).toMatchObject({ bodies: [{ key: "1:2" }, { key: "1:3" }], leftOut: 1 });
    expect(exoBodyLine(bodies, flt, [], "1:1")).toMatchObject({ bodies: [{ key: "1:1", noMatch: true }, { key: "1:2" }, { key: "1:3" }], leftOut: 0 });
  });
});

describe("the HUD's candidate list", () => {
  it("gets the filtered rows, and what was left out", () => {
    const flt = f({ minCredits: 1_500_000 });
    const some = slimBodyForHud(body(1, [bacterium, stratum]), flt) as unknown as { matches: SpeciesMatch[]; filtered?: unknown };
    expect(some.matches.map((m) => m.entry.displayName)).toEqual(["Stratum Tectonicas"]);
    expect(some.filtered).toEqual({ count: 1, leader: "Bacterium Aurasus 95 %" });
    const none = slimBodyForHud(body(2, [bacterium]), flt) as unknown as { filtered?: unknown };
    expect(none.filtered).toMatchObject({ noMatch: true });
    expect((slimBodyForHud(body(3, [bacterium])) as unknown as { filtered?: unknown }).filtered).toBeUndefined();
  });
});

describe("chance colours", () => {
  it("50 % and up as always, then yellow, orange and red, judged on the number as printed", () => {
    expect([95, 50, 49.6, 49, 25, 24.4, 10, 9.4, 0].map(chanceTone)).toEqual(["good", "good", "good", "fair", "fair", "low", "low", "poor", "poor"]);
    expect([null, undefined, NaN].map(chanceTone)).toEqual([null, null, null]);
  });
});
