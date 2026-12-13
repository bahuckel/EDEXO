/**
 * The Expedition drawer's "Known bodies, first footfall open" (plan-galaxy-search-11122026, 2026-12-13): who answered
 * and how old the flag is on every row; "unknown" bodies marked with both payouts, never as open.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpeditionKnownBodies, footfallWords, knownBodyLine, knownSourceLine } from "../src/client/ExpeditionKnownBodies.js";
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

  it("asks for a position when there is none; unknown bodies shown and marked by default", () => {
    const html = renderToStaticMarkup(createElement(ExpeditionKnownBodies, { from: null }));
    expect(html).toContain("No position yet");
    expect(html).toMatch(/<option value="include" selected="">Show, marked<\/option>/);
    expect(html).toContain("Known bodies, first footfall open · EDEXO-API");
  });
});
