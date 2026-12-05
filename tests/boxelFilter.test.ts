/**
 * The Boxels screen's filter (src/client/boxelFilter.ts; owner, 2026-10-05).
 */
import { describe, expect, it } from "vitest";
import { BOXEL_STAR_OPTIONS, boxelRowFilter, nobodyLogged } from "../src/client/boxelFilter.js";
import type { BoxelTableRowDTO } from "../src/shared/boxel.js";
import { STAR_CLASSES } from "../src/shared/galaxyTraits.js";

const row = (extra: Partial<BoxelTableRowDTO>): BoxelTableRowDTO => ({
  boxelId: "a",
  boxel: "AB-C d1",
  sector: "Eol Prou",
  n: 0,
  name: "Eol Prou AB-C d1-0",
  flown: true,
  skipped: false,
  visitedAt: null,
  systemAddress: null,
  from: "journal",
  mainStar: null,
  otherStars: [],
  starClasses: [],
  bodies: null,
  notables: [],
  bodyTypes: [],
  bio: null,
  ...extra,
});

describe("the Boxels filter", () => {
  it("Rare stars: a class under 1 in 500, recorded or predicted (owner 2026-12-05)", () => {
    const rare = boxelRowFilter("star", "rare");
    expect(BOXEL_STAR_OPTIONS.some((o) => o.value === "rare")).toBe(true);
    expect(rare(row({ mainStar: "MS-type star", starClasses: ["C"] }))).toBe(true);
    expect(rare(row({ mainStar: "M4 red giant", starClasses: ["M", "SG"] }))).toBe(true);
    expect(rare(row({ mainStar: "Wolf-Rayet NC", starClasses: ["W"] }))).toBe(true);
    // White dwarfs and B are not (owner 2026-12-05).
    expect(rare(row({ mainStar: "K5 Va", otherStars: ["white dwarf (DAV)"], starClasses: ["K", "D"] }))).toBe(false);
    expect(rare(row({ mainStar: "B3 Vz", starClasses: ["B"] }))).toBe(false);
    expect(rare(row({ mainStar: "black hole", starClasses: ["H"] }))).toBe(true);
    // Neutron stars, T Tauri and plain dwarfs are not.
    expect(rare(row({ mainStar: "neutron star", starClasses: ["N"] }))).toBe(false);
    expect(rare(row({ mainStar: "T Tauri star", starClasses: ["TTS"] }))).toBe(false);
    expect(rare(row({ mainStar: "M3 Va", starClasses: ["M"] }))).toBe(false);
    // Nothing recorded: the prediction's keys.
    expect(rare(row({ from: null, predictedStar: { stage: "wolfRayet", cls: "W", right: 0.9 } as never }))).toBe(true);
    expect(rare(row({ from: null, predictedStar: { stage: "main", cls: "M", right: 0.9 } as never }))).toBe(false);
  });

  it("Body type: a Helium gas giant matches, a Helium-rich one is never asked for", () => {
    const he = row({ bodyTypes: ["helium_gg"], notables: [{ kind: "helium", n: 1 }] });
    const plain = row({ bodyTypes: ["icy"] });
    expect(boxelRowFilter("body", "helium gas giant")(he)).toBe(true);
    expect(boxelRowFilter("body", "helium gas giant")(plain)).toBe(false);
    expect(boxelRowFilter("body", "helium rich gas giant")(he)).toBe(false);
    expect(boxelRowFilter("body", "ggg")(row({ notables: [{ kind: "green", n: 1 }] }))).toBe(true);
    expect(boxelRowFilter("body", "earth-like")(row({ bodyTypes: ["elw"] }))).toBe(true);
  });

  it("Star type: a class key exactly, a class name, or the star as scanned", () => {
    const r = row({ mainStar: "K5 V", otherStars: ["neutron star"], starClasses: ["K", "N"] });
    expect(boxelRowFilter("star", "K")(r)).toBe(true);
    expect(boxelRowFilter("star", "neutron")(r)).toBe(true);
    expect(boxelRowFilter("star", "M")(r)).toBe(false);
    expect(boxelRowFilter("star", "k5")(r)).toBe(true);
  });

  it("Star type: a predicted star (≈) by the classes it answers to, or by its words", () => {
    const k = row({ flown: false, from: null, predictedStar: { cls: "K", right: 0.97 } });
    const dead = row({ flown: false, from: null, predictedStar: { cls: "B", right: 0.9, stage: "collapsed" } });
    const small = row({ flown: false, from: null, predictedStar: { cls: "A", right: 0.9, stage: "small", likely: true } });
    expect(boxelRowFilter("star", "K")(k)).toBe(true);
    expect(boxelRowFilter("star", "G")(k)).toBe(false);
    // "neutron star or black hole" answers to both, never to the class it was born with.
    expect(boxelRowFilter("star", "neutron")(dead)).toBe(true);
    expect(boxelRowFilter("star", "black hole")(dead)).toBe(true);
    expect(boxelRowFilter("star", "B")(dead)).toBe(false);
    // A small star in another's place names no class: its words only, and "g" asks for class G, not "giant".
    expect(boxelRowFilter("star", "small")(small)).toBe(true);
    expect(boxelRowFilter("star", "M")(small)).toBe(false);
    expect(boxelRowFilter("star", "A")(small)).toBe(false);
    expect(boxelRowFilter("star", "g")(row({ flown: false, from: null, predictedStar: { cls: "B", right: 0.9, stage: "giant" } }))).toBe(false);
    expect(boxelRowFilter("star", "giant")(row({ flown: false, from: null, predictedStar: { cls: "B", right: 0.9, stage: "giant" } }))).toBe(true);
    // Mass code a's "not scoopable" mark names no class either: its words only.
    const noScoop = row({ flown: false, from: null, predictedStar: { cls: "L/T/Y", right: 0.997, noScoop: true } });
    expect(boxelRowFilter("star", "scoop")(noScoop)).toBe(true);
    expect(boxelRowFilter("star", "not scoopable")(noScoop)).toBe(true);
    expect(boxelRowFilter("star", "T")(noScoop)).toBe(false);
    expect(boxelRowFilter("star", "M")(noScoop)).toBe(false);
    // A recorded main star wins: the prediction is not asked.
    expect(boxelRowFilter("star", "K")(row({ mainStar: "G2 V", starClasses: ["G"], predictedStar: { cls: "K", right: 0.97 } }))).toBe(false);
  });

  it("Star type list: a prediction answers to every type its odds give 5 % or more (owner 2026-11-30)", () => {
    // A mass code h system of a boxel no known system shows the age of: a black hole likeliest, Wolf-Rayet 24 %.
    const h = row({
      flown: false,
      from: null,
      predictedStar: {
        cls: "B",
        right: 0.595,
        stage: "blackHole",
        likely: true,
        odds: [
          { key: "H", share: 0.595 },
          { key: "W", share: 0.239 },
          { key: "B", share: 0.079 },
          { key: "O", share: 0.056 },
          { key: "TTS", share: 0.01 },
        ],
        sub: "WO",
        ageSeen: "none",
      },
    });
    for (const key of ["W", "H", "B", "O"]) expect(boxelRowFilter("star", key)(h), key).toBe(true);
    // Under 5 %, and types it has no share of, never.
    for (const key of ["TTS", "AeBe", "C", "N"]) expect(boxelRowFilter("star", key)(h), key).toBe(false);
    // The list's keys are what the select hands the filter.
    expect(BOXEL_STAR_OPTIONS.map((o) => o.value)).toEqual(["", "rare", ...STAR_CLASSES.map((c) => c.key)]);
    expect(boxelRowFilter("star", "")(h)).toBe(true);
    // A carbon-likely giant answers to Carbon and to Giant; a Herbig star to Herbig Ae/Be.
    const giant = row({
      flown: false,
      from: null,
      predictedStar: { cls: "F", right: 0.99, stage: "giant", aged: "base", odds: [{ key: "C", share: 0.756 }, { key: "SG", share: 0.234 }], sub: "CN" },
    });
    expect(boxelRowFilter("star", "C")(giant)).toBe(true);
    expect(boxelRowFilter("star", "SG")(giant)).toBe(true);
    const herbig = row({ flown: false, from: null, predictedStar: { cls: "B", right: 0.83, stage: "herbig", likely: true } });
    expect(boxelRowFilter("star", "AeBe")(herbig)).toBe(true);
    expect(boxelRowFilter("star", "W")(herbig)).toBe(false);
  });

  it("Nobody logged: not flown, and nothing of it in the index, a look-up or a route", () => {
    expect(nobodyLogged(row({ flown: false, from: null }))).toBe(true);
    expect(nobodyLogged(row({ flown: false, from: null, gap: true }))).toBe(true);
    expect(nobodyLogged(row({ flown: false, from: null, catalogue: true }))).toBe(false); // review R5
    expect(nobodyLogged(row({ flown: false, from: null, notOnSpansh: true }))).toBe(true);
    expect(nobodyLogged(row({ flown: true, from: "journal" }))).toBe(false);
    expect(nobodyLogged(row({ flown: false, from: "index" }))).toBe(false);
    expect(nobodyLogged(row({ flown: false, from: "lookup" }))).toBe(false);
    expect(nobodyLogged(row({ flown: false, from: null, onRoute: true }))).toBe(false);
  });

  it("Exobio species and System name: plain substrings, an empty query lets all through", () => {
    const r = row({ bio: { signals: 2, seen: true, species: ["Stratum Tectonicas"] } });
    expect(boxelRowFilter("species", "stratum")(r)).toBe(true);
    expect(boxelRowFilter("species", "tussock")(r)).toBe(false);
    expect(boxelRowFilter("system", "d1-0")(r)).toBe(true);
    expect(boxelRowFilter("system", "  ")(r)).toBe(true);
  });
});
