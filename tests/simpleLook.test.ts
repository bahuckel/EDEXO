/**
 * @vitest-environment jsdom
 *
 * Compare's Simple look: a card per body with its predictions; the switch.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BodyComputed } from "../src/shared/types.js";
import { LookSwitch, SimpleLook } from "../src/client/SimpleLook.js";

function match(genus: string, name: string, chance: number, price: number, extra: Record<string, unknown> = {}) {
  return {
    entry: { id: name.toLowerCase().replace(/ /g, "-"), displayName: name, genus, genusDataDir: genus.toLowerCase() },
    presenceProbabilityPercent: chance,
    priceCredits: price,
    reasons: [],
    photoUrl: "",
    photoNote: null,
    ...extra,
  };
}

function body(key: string, label: string, matches: ReturnType<typeof match>[], landable = true): BodyComputed {
  const scan = { PlanetClass: "Rocky body", Atmosphere: "thin methane atmosphere", Landable: landable, SurfaceGravity: 1.29, SurfaceTemperature: 77.4, distanceFromArrivalLs: 4973.96 };
  return {
    state: { key, bodyName: `Sys ${label}`, biologicalSignals: matches.length ? 2 : 0, genusHints: null, organicGenusLocks: [], scan },
    mergedScan: scan,
    tabLabel: label,
    matches,
  } as unknown as BodyComputed;
}

describe("Simple look", () => {
  it("draws a card per body: name, facts, signals, species by genus with chance and value; unlikely rows left out", () => {
    const html = renderToStaticMarkup(
      createElement(SimpleLook, {
        bodies: [
          body("a", "3 h", [
            match("Bacterium", "Bacterium Bullaris", 62, 1_152_500, { predictedColour: "Cobalt" }),
            match("Bacterium", "Bacterium Vesicula", 20, 1_000_000),
            match("Osseus", "Osseus Pumice", 100, 3_156_300),
            match("Fungoida", "Fungoida Setisis", 5, 1_670_100, { unlikely: true }),
          ]),
          body("b", "3 j", [], false),
        ],
        onOpenBody: () => {},
      }),
    );
    expect(html.match(/class="simple-card"/g)).toHaveLength(2);
    expect(html).toContain(">3 h</button>");
    expect(html).toContain("Rocky · thin methane · 0.13\u00a0g · 77\u00a0K · 4,974\u00a0Ls");
    expect(html).toContain("2 bio");
    expect(html).toContain("Bullaris");
    expect(html).toContain("Cobalt");
    expect(html).toContain("62 %");
    expect(html).toContain("1.2M");
    expect(html).toContain("3.2M");
    expect(html).not.toContain("Setisis");
    expect(html).toContain("No prediction yet");
  });

  const draw = (b: BodyComputed) => {
    const page = new DOMParser().parseFromString(renderToStaticMarkup(createElement(SimpleLook, { bodies: [b], onOpenBody: () => {} })), "text/html");
    const text = (e: Element | null | undefined) => e?.textContent?.trim() ?? null;
    return {
      footfall: text(page.querySelector(".simple-card__footfall")),
      rows: [...page.querySelectorAll(".simple-card__genus")].map((g) => [
        text(g.querySelector(".simple-card__genus-name")),
        ...[...g.querySelectorAll(".simple-card__species > li")].map((li) => [...li.children].map(text).join("|") + (li.className ? " (faint)" : "")),
      ]),
    };
  };

  it("the first-footfall status stands beside the name, in the Advanced look's words; none where nothing is known", () => {
    const said = (facts: object, range?: object) => draw({ ...body("a", "1", []), footfallFacts: facts, exoPayoutRange: range ?? null } as unknown as BodyComputed).footfall;
    const free = { journalWasFootfalled: false, commanderFirstFootfall: false };
    expect(said(free)).toBe("Footfall OPEN");
    expect(said({ ...free, journalWasFootfalled: null })).toBe("Footfall OPEN ?");
    expect(said({ ...free, commanderFirstFootfall: true })).toBe("Footfall ⬢ YOURS");
    expect(said({ ...free, journalWasFootfalled: true })).toBe("Footfall OTHER CMDR");
    // The payout range goes first: it has the kind of system too.
    expect(said(free, { journalWasFootfalled: true, commanderFirstFootfall: false, noFootfallSystemKind: "bubble" })).toBe("Footfall BUBBLE");
    expect(draw(body("a", "1", [])).footfall).toBeNull();
  });

  it("a genus once, its kinds beside it without the genus in their names; a poor chance is faint", () => {
    const { rows } = draw(
      body("a", "1", [
        match("Brain Trees", "Brain Tree Roseum", 93, 1_593_700),
        match("Brain Trees", "Brain Tree Aureum", 7, 1_593_700),
        match("Anemone", "Luteolum Anemone", 60, 1_499_900),
        match("Crystalline Shards", "Crystalline Shards", 50, 1_628_800),
        match("Stratum", "Stratum Paleas", 40, 1_362_000, { predictedColour: "Lime" }),
      ]),
    );
    expect(rows).toEqual([
      ["Brain Trees", "Roseum|93 %|1.6M", "Aureum|7 %|1.6M (faint)"],
      ["Anemone", "Luteolum|60 %|1.5M"],
      ["Crystalline Shards", "|50 %|1.6M"],
      ["Stratum", "Paleas · Lime|40 %|1.4M"],
    ]);
  });

  it("says which look is on and names the key", () => {
    const html = renderToStaticMarkup(createElement(LookSwitch, { look: "simple", onChange: () => {}, keyBind: "Shift+L" }));
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Shift + L");
    expect(html.indexOf("Simple")).toBeLessThan(html.indexOf("Advanced"));
  });
});
