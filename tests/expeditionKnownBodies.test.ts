/**
 * The Expedition drawer's "Known bodies, first footfall open" (plan-galaxy-search-11122026, 2026-12-13): who answered
 * and how old the flag is on every row; "unknown" bodies marked with both payouts, never as open.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpeditionKnownBodies, footfallWords, knownBodyCells, knownBodyLine, knownSourceLine, knownSourceShort } from "../src/client/ExpeditionKnownBodies.js";
import type { KnownBodyDTO } from "../src/shared/dto/expedition.js";

const body = (over: Partial<KnownBodyDTO> = {}): KnownBodyDTO => ({
  bodyId: 3, name: "Sys A 3 a", footfall: "open", footfallAt: "2026-11-03T10:00:00.000Z", bioSignals: 2, type: "Rocky body", distLs: 400,
  baseCr: 2_000_000, valueCr: 10_000_000, species: [{ name: "Stratum Tectonicas", chancePct: 61, cr: 19_010_800 }, { name: "Bacterium Aurasus", chancePct: 40, cr: 1_000_000 }],
  ...over,
});

describe("known bodies", () => {
  it("says how old an open flag is, and both payouts for an unknown one", () => {
    expect(footfallWords(body())).toBe("walked on: no, as of 2026-11-03");
    expect(footfallWords(body({ footfall: "unknown", footfallAt: null }))).toBe("walked on: unknown (no scan said) · 2.0 M or 10.0 M CR");
  });

  it("names a body short, with its worth, its flag and its likeliest species", () => {
    expect(knownBodyLine({ name: "Sys A" }, body())).toBe(
      "3 a · 10.0 M CR first footfall · walked on: no, as of 2026-11-03 · Stratum Tectonicas 61 %, Bacterium Aurasus 40 %",
    );
    expect(knownBodyLine({ name: "Sys A" }, body({ footfall: "unknown", footfallAt: null, valueCr: 6_000_000, loggedByOthers: true }))).toContain(
      "≈6.0 M CR · walked on: unknown",
    );
    expect(knownBodyLine({ name: "Sys A" }, body({ loggedByOthers: true }))).toContain("others logged species here");
  });

  it("says who answered and how fresh", () => {
    expect(knownSourceLine({ asOf: "2026-12-12T20:00:00", bodiesAsked: 180, more: true, unknownShare: 0.5, unknown: "include", missing: 0 })).toBe(
      "Answered by EDEXO-API (galaxy file as of 2026-12-12) · 180 bodies, the nearest · unknown ones ranked as 50 % still open (measured on EDDN)",
    );
    expect(knownSourceLine({ asOf: null, bodiesAsked: 3, more: false, unknownShare: 0.5, unknown: "exclude", missing: 1 })).toBe(
      "Answered by EDEXO-API · 3 bodies · 1 system without bodies left out",
    );
  });

  it("shows a body in one short row, the whole sentence in its tooltip (owner 2026-12-13: \"very text heavy\")", () => {
    expect(knownBodyCells({ name: "Sys A" }, body())).toEqual({
      name: "3 a",
      worth: "10.0 M",
      marks: "",
      genera: "Stratum 61 % · Bacterium 40 %",
      title: knownBodyLine({ name: "Sys A" }, body()),
    });
    // Unknown and logged by others: the two marks; a likely genus without its chance; a genus that ends the name.
    const c = knownBodyCells(
      { name: "Sys A" },
      body({
        footfall: "unknown",
        footfallAt: null,
        loggedByOthers: true,
        species: [
          { name: "Luteolum Anemone", chancePct: 100, cr: 1 },
          { name: "Stratum Tectonicas", chancePct: 95, cr: 1 },
          { name: "Stratum Paleas", chancePct: 40, cr: 1 },
        ],
      }),
    );
    expect(c).toMatchObject({ worth: "≈10.0 M", marks: "?!", genera: "Anemone · Stratum" });
  });

  it("says in the footer how far the nearest bodies reach", () => {
    const sys = (distanceLy: number) => ({ distanceLy }) as never;
    expect(knownSourceShort({ asOf: "2026-12-10T13:20:29", bodiesAsked: 387, more: true, systems: [sys(12), sys(683.6)] })).toBe(
      "EDEXO-API · file 2026-12-10 · nearest 387 bodies, to 684 ly",
    );
    expect(knownSourceShort({ asOf: null, bodiesAsked: 3, more: false, systems: [sys(40)] })).toBe("EDEXO-API · 3 bodies");
  });

  it("asks for a position when there is none; unknown bodies shown and marked by default", () => {
    const html = renderToStaticMarkup(createElement(ExpeditionKnownBodies, { from: null }));
    expect(html).toContain("No position yet");
    expect(html).toMatch(/<option value="include" selected="">Show, marked<\/option>/);
    expect(html).toContain("Known bodies, first footfall open · EDEXO-API");
  });
});
