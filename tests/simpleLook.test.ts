/**
 * Compare's Simple look (plan-1.4.8 item 18, owner 2026-12-17): a card per body with its predictions; the switch.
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
    expect(html).toContain("Rocky · thin methane · 0.13 g · 77 K");
    expect(html).toContain("2 bio");
    expect(html).toContain("Bullaris");
    expect(html).toContain("Cobalt");
    expect(html).toContain("62 %");
    expect(html).toContain("1.2M");
    expect(html).toContain("3.2M");
    expect(html).not.toContain("Setisis");
    expect(html).toContain("No prediction yet");
  });

  it("says which look is on and names the key", () => {
    const html = renderToStaticMarkup(createElement(LookSwitch, { look: "simple", onChange: () => {}, keyBind: "Shift+L" }));
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Shift + L");
    expect(html.indexOf("Simple")).toBeLessThan(html.indexOf("Advanced"));
  });
});
