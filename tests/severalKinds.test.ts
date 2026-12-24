/**
 * @vitest-environment jsdom
 *
 * "More than one kind can grow here, each is sampled on its own.": Anemones and Brain Trees only, with two or more rows.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BodyComputed } from "../src/shared/types.js";
import { GenusMatchGroup } from "../src/client/GenusMatchGroup.js";
import { SimpleLook } from "../src/client/SimpleLook.js";
import { GenusSpeciesOdds } from "../src/client/SpeciesCardBits.js";
import { SEVERAL_KINDS_LINE, severalKindsCanGrow } from "../src/client/speciesMatchHelpers.js";
import { UiFeedbackProvider } from "../src/client/ui/feedback.js";

type Items = BodyComputed["matches"];

function match(dir: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    entry: { id: name.toLowerCase().replace(/ /g, "_"), displayName: name, genus: dir, genusDataDir: dir, criteria: {} },
    presenceProbabilityPercent: 40,
    genusSharePercent: 50,
    priceCredits: 1_000_000,
    reasons: [],
    photoUrl: "",
    photoNote: null,
    ...extra,
  };
}
const items = (...m: ReturnType<typeof match>[]) => m as unknown as Items;

const TREES = items(match("brain-tree", "Brain Tree Aureum"), match("brain-tree", "Brain Tree Ostrinum"));
const ANEMONES = items(match("anemone", "Croceum Anemone"), match("anemone", "Luteolum Anemone"));
const BACTERIA = items(match("bacterium", "Bacterium Aurasus"), match("bacterium", "Bacterium Tela"));

describe("more than one kind can grow here", () => {
  it("holds for two or more Anemones or Brain Trees and for no other genus", () => {
    expect(severalKindsCanGrow(TREES)).toBe(true);
    expect(severalKindsCanGrow(ANEMONES)).toBe(true);
    expect(severalKindsCanGrow(BACTERIA)).toBe(false);
    expect(severalKindsCanGrow(TREES.slice(0, 1))).toBe(false);
    expect(severalKindsCanGrow([])).toBe(false);
  });

  it("does not count unlikely rows, stays while one is unsampled and goes when all are done", () => {
    const [a, b] = TREES;
    expect(severalKindsCanGrow([a!, { ...b!, unlikely: true }])).toBe(false);
    expect(severalKindsCanGrow([{ ...a!, organicAnalysisComplete: true }, b!])).toBe(true);
    expect(severalKindsCanGrow(TREES.map((m) => ({ ...m, organicAnalysisComplete: true })))).toBe(false);
  });

  it("stands once in the genus box, in both views", () => {
    const draw = (list: Items, compactCandidateView: boolean) =>
      renderToStaticMarkup(
        createElement(
          UiFeedbackProvider,
          null,
          createElement(GenusMatchGroup, {
            group: { groupKey: "g", title: "Genus", items: list },
            scan: null,
            estimatedSurfaceTempK: null,
            comparisonBodySummary: "",
            compactCandidateView,
          }),
        ),
      );
    for (const compact of [true, false]) {
      expect(draw(TREES, compact).split(SEVERAL_KINDS_LINE)).toHaveLength(2);
      expect(draw(BACTERIA, compact)).not.toContain(SEVERAL_KINDS_LINE);
    }
  });

  it("stands in the Simple look's card too", () => {
    const draw = (list: Items) =>
      renderToStaticMarkup(
        createElement(SimpleLook, {
          bodies: [
            { state: { key: "a", bodyName: "Sys 1", biologicalSignals: 1, genusHints: null, organicGenusLocks: [], scan: null }, mergedScan: null, tabLabel: "1", matches: list },
          ] as unknown as BodyComputed[],
          onOpenBody: () => {},
        }),
      );
    expect(draw(ANEMONES).split(SEVERAL_KINDS_LINE)).toHaveLength(2);
    expect(draw(BACTERIA)).not.toContain(SEVERAL_KINDS_LINE);
  });

  it("the odds line above it does not say one of them", () => {
    const draw = (list: Items, confirmed: boolean) =>
      renderToStaticMarkup(createElement(GenusSpeciesOdds, { items: list.map((m) => ({ ...m, spatialGateUnresolved: true })) as Items, confirmed }));
    expect(draw(TREES, true)).toContain("DSS confirmed — one or more of:");
    expect(draw(TREES, false)).toContain("If this genus is here, one or more of:");
    expect(draw(BACTERIA, true)).toContain("DSS confirmed — one of:");
  });
});
