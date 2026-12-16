import { describe, expect, it } from "vitest";
import { colourGemTier, fmtSharePct, speciesColourCounts } from "../src/shared/rareColour.js";
import { RARITY_TIERS } from "../src/shared/speciesRarity.js";
import { colourCountsSource, colourRarity, speciesColourCountsFor } from "../src/server/codexVariantCounts.js";
import { buildFieldGuide } from "../src/server/fieldGuide.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { getProjectRoot } from "../src/server/paths.js";
import { keepByColour, speciesColours } from "../src/client/encyclopedia/colourFilter.js";

/** Rarest first: a lower index is rarer. */
const rank = (t: string) => RARITY_TIERS.findIndex((x) => x.tier === t);

describe("colour helix on the species' rarity scale (1.4.8, owner 2026-12-17: \"Galaxy scale\")", () => {
  it("multiplies the species' body share by the colour's share of it, through the species' cut-offs", () => {
    // Aleoida arcus: 2.6 % of the bio bodies of its planet types (Rare).
    expect(colourGemTier(14_727, 43, 0.026261)).toMatchObject({ tier: "rare" });
    expect(colourGemTier(12_158, 35.4, 0.026261)).toMatchObject({ tier: "epic" });
    expect(colourGemTier(3_052, 8.9, 0.026261)).toMatchObject({ tier: "legendary" });
    expect(colourGemTier(26, 0.08, 0.026261).bodyShare).toBeCloseTo(0.000021, 6);
    // A colour that is all of a common species stays common.
    expect(colourGemTier(80_000, 100, 0.2)).toMatchObject({ tier: "common" });
  });

  it("falls back to the colour's own systems on the species' system cut-offs without a body share", () => {
    expect(colourGemTier(50_000, 50, null)).toEqual({ tier: "common", bodyShare: null });
    expect(colourGemTier(19_000, 50, null).tier).toBe("uncommon");
    expect(colourGemTier(7_500, 50, null).tier).toBe("rare");
    expect(colourGemTier(2_500, 50, null).tier).toBe("epic");
    expect(colourGemTier(2_499, 50, null).tier).toBe("legendary");
  });

  it("counts a species' colours as shares of its finds, commonest first, a colour named twice added up", () => {
    const c = speciesColourCounts(
      [
        { colour: "Teal", systems: 900 },
        { colour: "Indigo", systems: 5 },
        { colour: "Teal", systems: 90 },
        { colour: "Grey", systems: 0 },
      ],
      0.2,
    );
    expect(c.map((x) => x.colour)).toEqual(["Teal", "Indigo"]);
    expect(c[0]).toMatchObject({ systems: 990, tier: "common" });
    expect(c[1]).toMatchObject({ systems: 5, sharePct: 0.503, tier: "legendary" });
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

  it("lists every colour of Aleoida arcus, the Amethyst EDSM's table lacks too, Indigo Legendary", () => {
    const arcus = speciesColourCountsFor(root, "Aleoida arcus", 0.026261);
    const by = Object.fromEntries(arcus.map((c) => [c.colour, c]));
    expect(arcus[0]!.colour).toBe("Turquoise");
    expect(by.Turquoise!.tier).toBe("rare");
    expect(by.Indigo!.tier).toBe("legendary");
    expect(by.Indigo!.systems).toBeGreaterThanOrEqual(24);
    expect(by.Amethyst!.systems).toBeGreaterThanOrEqual(7);
    expect(arcus.reduce((a, c) => a + c.sharePct, 0)).toBeCloseTo(100, 0);
    expect(colourCountsSource(root)?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("gives the [RARE] mark a colour EDSM's table lacks (Aleoida arcus Amethyst)", () => {
    const r = colourRarity(root, "Aleoida arcus", "Amethyst", null);
    expect(r).toHaveLength(1);
    expect(r[0]!.galaxySystems).toBeGreaterThanOrEqual(7);
  });

  it("puts the counts on the field guide's species, no colour more common than its species", () => {
    buildEncyclopediaPayload();
    const db = getCachedSpeciesDatabase();
    const guide = buildFieldGuide(root, db);
    const arcus = guide.genera.find((g) => g.id === "aleoida")!.species.find((s) => s.name === "Aleoida arcus")!;
    expect(arcus.colourCounts?.some((c) => c.colour === "Indigo" && c.tier === "legendary")).toBe(true);
    expect(guide.colourCounts?.asOf).toBeTruthy();
    const species = guide.genera.flatMap((g) => g.species);
    const withCounts = species.filter((s) => s.colourCounts?.length);
    // Every species with colour variants (the other 36 carry their colour in the name: Brain Trees, Anemones, Tubers…).
    expect(withCounts.length).toBeGreaterThanOrEqual(90);
    for (const s of withCounts) {
      const own = db.species.find((e) => e.id === s.id)?.rarity?.tier;
      if (!own) continue;
      for (const c of s.colourCounts!) expect(rank(c.tier), `${s.name} ${c.colour}`).toBeLessThanOrEqual(rank(own));
    }
  });
});

describe("the Encyclopedia's Colour and Rarity filters", () => {
  const counts = speciesColourCounts(
    [
      { colour: "Teal", systems: 9000 },
      { colour: "Indigo", systems: 24 },
      { colour: "Amethyst", systems: 7 },
    ],
    0.2,
  );
  const colours = speciesColours(["Teal", "Indigo"], counts);

  it("offers the table's colours and every logged one", () => {
    expect(colours).toEqual(["Teal", "Indigo", "Amethyst"]);
  });

  it("keeps a species by colour, by rarity, and by that colour's rarity when both are picked", () => {
    expect(keepByColour(colours, counts, "Indigo", "")).toBe(true);
    expect(keepByColour(colours, counts, "Lime", "")).toBe(false);
    expect(keepByColour(colours, counts, "", "legendary")).toBe(true);
    expect(keepByColour(colours, counts, "", "uncommon")).toBe(false);
    expect(keepByColour(colours, counts, "Teal", "legendary")).toBe(false);
    expect(keepByColour(colours, counts, "Teal", "common")).toBe(true);
    expect(keepByColour(colours, counts, "Amethyst", "legendary")).toBe(true);
    expect(keepByColour(colours, undefined, "", "rare")).toBe(false);
  });
});
