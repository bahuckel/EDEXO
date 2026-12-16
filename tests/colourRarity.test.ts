import { describe, expect, it } from "vitest";
import { colourRarityTier, fmtSharePct, speciesColourCounts } from "../src/shared/rareColour.js";
import { colourCountsSource, colourRarity, speciesColourCountsFor } from "../src/server/codexVariantCounts.js";
import { buildFieldGuide } from "../src/server/fieldGuide.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { getProjectRoot } from "../src/server/paths.js";
import { keepByColour, speciesColours } from "../src/client/encyclopedia/colourFilter.js";

describe("colour rarity tiers (1.4.8, owner 2026-12-16)", () => {
  it("very rare at 10 systems or 0.1 % or less, rare under 1 %, uncommon under 5 %, else common", () => {
    expect(colourRarityTier(10, 30)).toBe("very-rare");
    expect(colourRarityTier(500, 0.1)).toBe("very-rare");
    expect(colourRarityTier(11, 0.11)).toBe("rare");
    expect(colourRarityTier(400, 0.99)).toBe("rare");
    expect(colourRarityTier(400, 1)).toBe("uncommon");
    expect(colourRarityTier(400, 4.99)).toBe("uncommon");
    expect(colourRarityTier(400, 5)).toBe("common");
  });

  it("counts a species' colours as shares of its finds, commonest first, a colour named twice added up", () => {
    const c = speciesColourCounts([
      { colour: "Teal", systems: 900 },
      { colour: "Indigo", systems: 5 },
      { colour: "Teal", systems: 90 },
      { colour: "Grey", systems: 0 },
    ]);
    expect(c.map((x) => x.colour)).toEqual(["Teal", "Indigo"]);
    expect(c[0]).toMatchObject({ systems: 990, tier: "common" });
    expect(c[1]).toMatchObject({ systems: 5, sharePct: 0.503, tier: "very-rare" });
    expect(speciesColourCounts([])).toEqual([]);
  });

  it("writes shares readably", () => {
    expect(fmtSharePct(42.87)).toBe("43 %");
    expect(fmtSharePct(8.9)).toBe("8.9 %");
    expect(fmtSharePct(0.33)).toBe("0.33 %");
    expect(fmtSharePct(0.003)).toBe("< 0.01 %");
  });
});

describe("colour counts from the shipped file", () => {
  const root = getProjectRoot();

  it("lists every colour of Aleoida arcus, Indigo and the Amethyst EDSM's table lacks among the very rare", () => {
    const arcus = speciesColourCountsFor(root, "Aleoida arcus");
    const by = Object.fromEntries(arcus.map((c) => [c.colour, c]));
    expect(arcus[0]!.colour).toBe("Turquoise");
    expect(by.Indigo!.tier).toBe("very-rare");
    expect(by.Indigo!.systems).toBeGreaterThanOrEqual(24);
    expect(by.Amethyst!.systems).toBeGreaterThanOrEqual(7);
    expect(by.Turquoise!.tier).toBe("common");
    expect(arcus.reduce((a, c) => a + c.sharePct, 0)).toBeCloseTo(100, 0);
    expect(colourCountsSource(root)?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("gives the [RARE] mark a colour EDSM's table lacks (Aleoida arcus Amethyst)", () => {
    const r = colourRarity(root, "Aleoida arcus", "Amethyst", null);
    expect(r).toHaveLength(1);
    expect(r[0]!.galaxySystems).toBeGreaterThanOrEqual(7);
  });

  it("puts the counts on the field guide's species", () => {
    buildEncyclopediaPayload();
    const guide = buildFieldGuide(root, getCachedSpeciesDatabase());
    const arcus = guide.genera.find((g) => g.id === "aleoida")!.species.find((s) => s.name === "Aleoida arcus")!;
    expect(arcus.colourCounts?.some((c) => c.colour === "Indigo" && c.tier === "very-rare")).toBe(true);
    expect(guide.colourCounts?.asOf).toBeTruthy();
    const withCounts = guide.genera.flatMap((g) => g.species).filter((s) => s.colourCounts?.length);
    // Every species with colour variants (the other 36 carry their colour in the name: Brain Trees, Anemones, Tubers…).
    expect(withCounts.length).toBeGreaterThanOrEqual(90);
  });
});

describe("the Encyclopedia's Colour and Rarity filters", () => {
  const counts = speciesColourCounts([
    { colour: "Teal", systems: 9000 },
    { colour: "Indigo", systems: 24 },
    { colour: "Amethyst", systems: 7 },
  ]);
  const colours = speciesColours(["Teal", "Indigo"], counts);

  it("offers the table's colours and every logged one", () => {
    expect(colours).toEqual(["Teal", "Indigo", "Amethyst"]);
  });

  it("keeps a species by colour, by rarity, and by that colour's rarity when both are picked", () => {
    expect(keepByColour(colours, counts, "Indigo", "")).toBe(true);
    expect(keepByColour(colours, counts, "Lime", "")).toBe(false);
    expect(keepByColour(colours, counts, "", "very-rare")).toBe(true);
    expect(keepByColour(colours, counts, "", "uncommon")).toBe(false);
    expect(keepByColour(colours, counts, "Teal", "very-rare")).toBe(false);
    expect(keepByColour(colours, counts, "Amethyst", "very-rare")).toBe(true);
    expect(keepByColour(colours, undefined, "", "rare")).toBe(false);
  });
});
