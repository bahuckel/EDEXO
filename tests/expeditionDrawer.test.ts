/**
 * The expedition drawer's pieces (plan 2.5, 2026-10-11): boxels coloured by rank from dim to bright, sized by
 * the systems they hold, the hover card's words, and the drawer with no position yet.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpeditionDrawer, crShort, expeditionColours, expeditionScore, expeditionSize, expeditionTip, spanshLine, targetLabelOf } from "../src/client/ExpeditionDrawer.js";
import { ExpeditionKnownSystems, knownSystemWords } from "../src/client/ExpeditionKnownSystems.js";
import { heliumStatus, knownOnlyParams, searchedWhere, SearchNotes, systemsWords } from "../src/client/ExpeditionSearchRows.js";
import { heliumRichWords, heliumSource } from "../src/shared/heliumWords.js";
import type { ExpeditionBoxelDTO, ExpeditionFieldDTO, KnownSystemDetailDTO } from "../src/shared/dto/expedition.js";

const boxel = (key: string, evPerJump: number, over: Partial<ExpeditionBoxelDTO> = {}): ExpeditionBoxelDTO => ({
  key, code: "d", name: `Swoilz ${key} d4`, mixed: false, center: { x: 0, y: 0, z: 0 }, cubeLy: 80, distanceLy: 120, region: "Inner Orion Spur",
  systems: 300, pBio: 0.075, recorded: 2, visited: 0, ev: evPerJump * 300, jumps: 302, evPerJump, topGenera: [{ genus: "Stratum", share: 0.3 }], ...over,
});
const field = (boxels: ExpeditionBoxelDTO[], species: string | null = null): ExpeditionFieldDTO => ({
  from: { x: 0, y: 0, z: 0 }, radiusLy: 500, jumpRangeLy: 60, scored: boxels.length, skipped: [], species, rule: null, boxels, builtAt: "2026-10-11",
});

describe("known boxels", () => {
  it("says what is proven of a boxel's size, else what is expected", () => {
    expect(systemsWords(boxel("a", 1))).toBe("300 systems");
    expect(systemsWords(boxel("a", 1, { proven: { systems: 48, known: 12 } }))).toBe("at least 48 systems, 12 known");
    // A look-up says by itself how many are known.
    expect(systemsWords(boxel("a", 1, { proven: { systems: 1, known: 1 }, spansh: { known: 1, found: 0, whole: 0, fetchedAt: "" } }))).toBe("at least 1 system");
  });

  it("sends the sizes only with the check on", () => {
    expect(knownOnlyParams({ on: false, from: 20, to: 100 })).toEqual({});
    expect(knownOnlyParams({ on: true, from: 20, to: null })).toEqual({ known: "1", sysFrom: "20" });
  });

  it("says what was left out, and when the answer is not whole", () => {
    const notes = (over: Partial<ExpeditionFieldDTO>) => renderToStaticMarkup(createElement(SearchNotes, { field: { ...field([]), known: true, ...over } }));
    expect(notes({ unknownOut: 7791 })).toContain("7,791 boxels where nobody has found a system yet left out.");
    expect(notes({ sizeOut: 1, systemsFrom: 20 })).toContain("1 known boxel without 20 or more systems left out.");
    expect(notes({ sizeOut: 5, systemsFrom: 20, systemsTo: 100 })).toContain("without 20 to 100 systems");
    expect(notes({ sizeOut: 5, systemsTo: 100 })).toContain("without 100 or fewer systems");
    expect(notes({ knownAsk: "asking" })).toContain("Still asking EDEXO-API");
    expect(notes({ knownAsk: "off" })).toContain("only the boxels known on this PC are listed");
    // Every list's sizes are asked for, which is nobody's business there.
    expect(notes({ known: undefined, knownAsk: "asking" })).not.toContain("EDEXO-API");
  });
});

describe("expedition drawer", () => {
  it("colours by rank: the best boxel brightest, the worst dimmest", () => {
    const c = expeditionColours(field([boxel("a", 1e6), boxel("b", 9e6), boxel("c", 4e6)]));
    const lum = (k: string) => c.get(k)!.reduce((x, y) => x + y, 0);
    expect(lum("b")).toBeGreaterThan(lum("c"));
    expect(lum("c")).toBeGreaterThan(lum("a"));
    // Species mode ranks by bodies per jump instead.
    const s = expeditionColours(field([boxel("a", 9e6, { speciesBodies: 1 }), boxel("b", 1e6, { speciesBodies: 50 })], "x"));
    expect(s.get("b")![0]).toBeGreaterThan(s.get("a")![0]);
  });

  it("sizes by systems, within 5 to 13 px", () => {
    expect(expeditionSize(boxel("a", 1, { systems: 1 }))).toBe(5);
    expect(expeditionSize(boxel("a", 1, { systems: 3000 }))).toBeLessThanOrEqual(13);
    expect(expeditionSize(boxel("a", 1, { systems: 3000 }))).toBeGreaterThan(expeditionSize(boxel("a", 1, { systems: 20 })));
  });

  it("says what a boxel holds on hover, and the commander's own systems when he has been", () => {
    const t = expeditionTip(boxel("a", 7.9e6, { visited: 12 }), false);
    expect(t.title).toBe("Swoilz a d4");
    expect(t.line).toContain("7.9 M CR per jump");
    expect(t.note).toContain("12 yours");
    expect(expeditionTip(boxel("a", 1, { name: null }), false).title).toBe("d boxel (unnamed sector)");
    expect(crShort(2.89e9)).toBe("2.9 B");
  });

  it("says what a boxel reads in helium, measured or only expected, and ranks by it", () => {
    const measured = boxel("a", 9e6, { helium: { pct: 33.62, from: "edastro", n: 1, rich: 0.85 } });
    const expected = boxel("b", 1e6, { helium: { pct: 34.1, from: "star", n: 2, margin: 0.9 }, spansh: { known: 9, whole: 2, fetchedAt: "2026-12-20", source: "edexo-api" } });
    expect(expeditionTip(measured, false, targetLabelOf("helium:29.5")).line).toBe("120 ly · 33.6 % helium, measured · about 300 systems");
    expect(expeditionTip(expected, false).line).toContain("≈34.1 % helium expected");
    expect(expeditionScore(expected, false)).toBeGreaterThan(expeditionScore(measured, false));
    expect(spanshLine(expected)).toBe(" · EDEXO-API: 9 known · 2 fully explored");
    expect(heliumSource(measured.helium!)).toBe("measured by other commanders in 1 system there (EDAstro)");
    expect(heliumSource(expected.helium!)).toBe("expected from 2 main stars there, give or take 0.9; no gas giant has been read yet");
    expect(heliumSource({ pct: 31, from: "scan", n: 3 })).toBe("measured in your own gas giant scans in 3 systems there");
    expect(heliumRichWords(measured.helium!)).toContain("85 %");
    expect(heliumRichWords(expected.helium!)).toBe("");
  });

  it("says what a helium or name search looked through, and why it found nothing", () => {
    const f = (over: Partial<ExpeditionFieldDTO>): ExpeditionFieldDTO => ({ ...field([boxel("a", 1)]), scored: 275, helium: { min: 29.5, first: "near", full: true }, ...over });
    expect(heliumStatus(f({ galaxy: true, name: "GG-" }), null)).toBe("275 boxels named GG- with 29.5 % helium or more across the galaxy, nearest first");
    expect(heliumStatus(f({ galaxy: true, helium: { min: 0, first: "near", full: true, withinLy: 1000 } }), null)).toBe("275 boxels with a helium reading within 1,000 ly, nearest first");
    expect(heliumStatus(f({ galaxy: true, helium: { min: 0, first: "high", full: true } }), null)).toBe("The boxels with the most helium across the galaxy");
    expect(heliumStatus(f({ sector: "Swoilz", name: "swoilz" }), null)).toBe("275 boxels with 29.5 % helium or more in Swoilz, nearest first");
    expect(heliumStatus(f({ scored: 1, sector: "Swoilz", name: "Swoilz GG-" }), null)).toBe("1 boxel named Swoilz GG- with 29.5 % helium or more");
    expect(searchedWhere(f({ helium: undefined, to: { x: 0, y: 0, z: 2000 }, widthLy: 250 }), "There")).toBe(" along 2,000 ly to There, 250 ly either side");
    const notes = (over: Partial<ExpeditionFieldDTO>) => renderToStaticMarkup(createElement(SearchNotes, { field: f(over) }));
    expect(notes({ noSector: "Nosuch" })).toContain("No sector is called");
    expect(notes({ finishedOut: 3 })).toContain("3 fully explored boxels left out");
    expect(notes({ helium: { min: 0, first: "near", full: false } })).toContain("full metallicity file");
    expect(notes({})).toBe("");
  });

  it("lists a boxel's known systems by what is left in them", () => {
    const s = (over: Partial<KnownSystemDetailDTO>): KnownSystemDetailDTO => ({ name: "Swoilz AA-A d4-1", state: "open", bodies: 8, of: 12, ...over });
    expect(knownSystemWords(s({}))).toBe("8 of 12 bodies");
    expect(knownSystemWords(s({ bodies: null }))).toBe("not all of its 12 bodies");
    expect(knownSystemWords(s({ bodies: 9, of: null }))).toBe("9 bodies known, a number is missing");
    expect(knownSystemWords(s({ state: "unsure", bodies: 1, of: null }))).toBe("1 body known, no total reported");
    expect(knownSystemWords(s({ state: "none", bodies: 0, of: null }))).toBe("no bodies on record");
    expect(knownSystemWords(s({ state: "whole", bodies: 12 }))).toBe("all 12 bodies known");
    const known = [s({}), s({ name: "Swoilz AA-A d4-2", state: "whole", bodies: 5, of: 5, yours: true })];
    const html = (openOnly: boolean) => renderToStaticMarkup(createElement(ExpeditionKnownSystems, { known, counts: { open: 1, none: 0, unsure: 0, whole: 1 }, openOnly }));
    expect(html(true)).toContain("Known, not fully explored: 1 (1 more is finished)");
    expect(html(true)).not.toContain("d4-2");
    expect(html(false)).toContain("you were here");
  });

  it("asks for a position when there is none", () => {
    const html = renderToStaticMarkup(
      createElement(ExpeditionDrawer, {
        ship: null, selected: null, field: null, setField: () => {}, planKeys: [], setPlanKeys: () => {}, plan: null, setPlan: () => {}, onFocus: () => {},
      }),
    );
    expect(html).toContain("No position yet");
  });
});
