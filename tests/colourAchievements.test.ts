import { describe, expect, it } from "vitest";
import { buildAchievementSets, plantEntry, type PlantEntry } from "../src/shared/achievements.js";
import { achievementDetail, achievementsList } from "../src/server/achievements.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { getProjectRoot } from "../src/server/paths.js";
import { GameStateStore } from "../src/server/gameState.js";

describe("colour achievement sets (1.4.8, owner 2026-12-17)", () => {
  const e = (key: string, name: string): [string, PlantEntry] => [key, plantEntry(key, name)!];
  const entries = new Map([
    e("codex_ent_aleoids_01_k", "Aleoida Arcus - Turquoise"),
    e("codex_ent_aleoids_01_d", "Aleoida Arcus - Indigo"),
    e("codex_ent_stratum_01_y", "Stratum Excutitus - Indigo"),
    e("codex_ent_sphere", "Luteolum Anemone"),
  ]);
  const colourTiers: Record<string, "rare" | "legendary"> = {
    codex_ent_aleoids_01_k: "rare",
    codex_ent_aleoids_01_d: "legendary",
    codex_ent_stratum_01_y: "legendary",
  };
  const colourOf = (k: string) => {
    const n = entries.get(k)!.name;
    return n.includes(" - ") ? n.split(" - ")[1]! : null;
  };
  const build = (withColours: boolean) =>
    buildAchievementSets({
      entries,
      regions: [{ name: "The Veils", key: "veils", entries: new Set(entries.keys()) }],
      done: new Map(),
      galaxyTier: () => "common",
      regionTier: () => ({ found: true, tier: "common" }),
      ...(withColours
        ? {
            colourOf,
            colourTier: (k: string) => colourTiers[k] ?? null,
            // In The Veils the Turquoise is legendary too (its share there is smaller).
            regionColourTier: (_r: string, k: string) => (colourTiers[k] ? "legendary" : null),
          }
        : {}),
    });

  it("cuts a set per colour helix and per colour, galaxy-wide, and per colour helix in each region", () => {
    const sets = build(true);
    const by = (id: string) => sets.find((s) => s.id === id);
    expect(by("galaxy:colour-tier:legendary")).toMatchObject({
      kind: "colourRarity",
      name: "Legendary colours — Galaxy",
      tier: "legendary",
      entries: ["codex_ent_aleoids_01_d", "codex_ent_stratum_01_y"],
    });
    expect(by("galaxy:colour-tier:rare")!.entries).toEqual(["codex_ent_aleoids_01_k"]);
    expect(by("galaxy:colour:indigo")).toMatchObject({
      kind: "colour",
      name: "Indigo — Galaxy",
      colour: "Indigo",
      entries: ["codex_ent_aleoids_01_d", "codex_ent_stratum_01_y"],
    });
    expect(by("galaxy:colour:turquoise")!.entries).toEqual(["codex_ent_aleoids_01_k"]);
    expect(by("region:veils:colour-tier:legendary")).toMatchObject({
      kind: "regionColourRarity",
      name: "Legendary colours — The Veils",
      region: { name: "The Veils", key: "veils" },
    });
    expect(by("region:veils:colour-tier:legendary")!.entries).toHaveLength(3);
  });

  it("leaves a plant without colours (the legacy ones) out of the colour sets", () => {
    const colourSets = build(true).filter((s) => s.kind === "colour" || s.kind === "colourRarity" || s.kind === "regionColourRarity");
    for (const s of colourSets) expect(s.entries).not.toContain("codex_ent_sphere");
  });

  it("cuts no colour sets without the colour inputs (older callers)", () => {
    expect(build(false).some((s) => s.kind === "colour" || s.kind === "colourRarity" || s.kind === "regionColourRarity")).toBe(false);
  });
});

describe("colour achievements from the shipped data", () => {
  it("hold every colour variant, the ones EDSM's dump lacks too, and Arcus Indigo among the Legendary colours", () => {
    buildEncyclopediaPayload();
    const list = achievementsList(getProjectRoot(), new GameStateStore(), getCachedSpeciesDatabase().species);
    const by = (id: string) => list.achievements.find((a) => a.id === id);
    // 776 entries from EDSM's dump and Ingensradices, + 36 named by the codex counts (Cactoida pullulanta Green…).
    expect(by("galaxy")!.total).toBeGreaterThanOrEqual(812);
    expect(by("galaxy:colour-tier:legendary")!.total).toBeGreaterThan(100);
    expect(by("galaxy:colour:indigo")!.total).toBeGreaterThan(20);
    expect(list.achievements.filter((a) => a.kind === "colour").length).toBeGreaterThanOrEqual(20);
    expect(list.achievements.some((a) => a.kind === "regionColourRarity" && a.region === "Inner Orion Spur")).toBe(true);
    const keys = (id: string) =>
      achievementDetail(getProjectRoot(), new GameStateStore(), getCachedSpeciesDatabase().species, id)!.entries.map((x) => x.key);
    expect(keys("galaxy:colour-tier:legendary")).toContain("codex_ent_aleoids_01_d");
    expect(keys("galaxy:colour:indigo")).toContain("codex_ent_aleoids_01_d");
    expect(keys("galaxy")).toContain("codex_ent_aleoids_01_y");
    expect(keys("galaxy:colour:amethyst")).toContain("codex_ent_aleoids_01_y");
  });
});
