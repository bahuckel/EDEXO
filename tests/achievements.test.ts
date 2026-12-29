/**
 * Achievements (owner, 2026-09-27): which codex entries count, how the sets are cut, the steps, and
 * what the journal records. The rules are in src/shared/dto/achievements.ts.
 */
import { describe, expect, it } from "vitest";
import {
  achievementDto,
  achievementStep,
  achievementThresholds,
  buildAchievementSets,
  closestToMedal,
  doneCount,
  isEntryDone,
  nextMedal,
  achievementProgress,
  groupCodexKeys,
  STAR_GROUPS,
  systemNameKey,
  WORLD_GROUPS,
  isPlantKey,
  plantEntry,
  type PlantEntry,
} from "../src/shared/achievements.js";
import { progressOf } from "../src/server/achievements.js";
import { GameStateStore } from "../src/server/gameState.js";
import type { JournalLine } from "../src/shared/types.js";

describe("the next medal", () => {
  const set = (name: string, done: number, total: number) => ({ name, done, total, step: achievementStep(done, total), thresholds: achievementThresholds(total) });
  it("says which one and how many are missing, and nothing at Gold or for an empty set", () => {
    expect(nextMedal(set("a", 9, 38))).toEqual({ step: 1, need: 1, share: 0.9 });
    expect(nextMedal(set("a", 7, 8))).toEqual({ step: 3, need: 1, share: 7 / 8 });
    // Of two, the first is Silver at once; the only one of one is Gold.
    expect(nextMedal(set("a", 0, 2))).toMatchObject({ step: 2, need: 1 });
    expect(nextMedal(set("a", 0, 1))).toMatchObject({ step: 3, need: 1 });
    expect(nextMedal(set("a", 8, 8))).toBeNull();
    expect(nextMedal(set("a", 0, 0))).toBeNull();
  });
  it("puts the fewest missing first, then the furthest along, and leaves out sets not begun and Gold", () => {
    const sets = [set("two short", 13, 57), set("not begun", 0, 4), set("1 of 2", 1, 8), set("gold", 5, 5), set("11 of 12", 11, 47), set("b, 7 of 8", 7, 8), set("a, 7 of 8", 7, 8)];
    expect(closestToMedal(sets).map((a) => a.name)).toEqual(["11 of 12", "a, 7 of 8", "b, 7 of 8", "1 of 2", "two short"]);
  });
});

describe("which codex entries are plants", () => {
  it("takes the sampled genera with their variant as the name", () => {
    expect(plantEntry("codex_ent_fungoids_01_tellurium", "Fungoida Setisis - Yellow")).toEqual({
      key: "codex_ent_fungoids_01_tellurium",
      name: "Fungoida Setisis - Yellow",
      genus: "Fungoida",
    });
  });
  it("spells EDSM's four 'Bacteria' entries as Bacterium, so they join the genus", () => {
    expect(plantEntry("codex_ent_bacterial_04_polonium", "Bacteria Acies - Magenta")?.genus).toBe(
      "Bacterium",
    );
  });
  it("takes the legacy plants under their own genus", () => {
    expect(plantEntry("codex_ent_sphereefgh_02", "Prasinum Bioluminescent Anemone")?.genus).toBe("Anemone");
    expect(plantEntry("codex_ent_seed", "Roseum Brain Tree")?.genus).toBe("Brain Tree");
    expect(plantEntry("codex_ent_tubeabcd_01", "Prasinum Sinuous Tubers")?.genus).toBe("Sinuous Tubers");
    expect(plantEntry("codex_ent_vents", "Amphora Plants")?.genus).toBe("Amphora Plants");
    expect(plantEntry("codex_ent_cone", "Bark Mounds")?.genus).toBe("Bark Mounds");
    expect(plantEntry("codex_ent_ground_struct_ice", "Crystalline Shards")?.genus).toBe("Crystalline Shards");
  });
  it("takes Ingensradices unicus (HIP 87621, not in EDSM's dump yet) as a sampled plant of its own genus", () => {
    expect(plantEntry("codex_ent_ingensradices_unicus", "Ingensradices Unicus")).toMatchObject({
      genus: "Ingensradices",
    });
  });
  it("does not mistake Tubus for Sinuous Tubers", () => {
    expect(plantEntry("codex_ent_tubus_01_a", "Tubus Conifer - Indigo")).toMatchObject({
      genus: "Tubus",
    });
  });
  it("leaves out geology, space life and clouds", () => {
    expect(plantEntry("codex_ent_fumarole_watergeysers", "Water Fumarole")).toBeNull();
    expect(plantEntry("codex_ent_s_seed_sdtp01_bl", "Caeruleum peduncle Pod")).toBeNull();
    expect(plantEntry("codex_ent_gas_clds_blue", "Caeruleum Lagrange Cloud")).toBeNull();
    for (const k of ["codex_ent_fumarole_watergeysers", "codex_ent_s_seed_sdtp01_bl", "codex_ent_gas_clds_blue", ""])
      expect(isPlantKey(k)).toBe(false);
    for (const k of ["codex_ent_tubus_01_a", "Codex_Ent_Cone"]) expect(isPlantKey(k)).toBe(true);
    expect(plantEntry("codex_ent_l_cry_iccry_bl", "Lindigoticum Ice Crystals")).toBeNull();
  });
});

describe("steps", () => {
  it("bronze 25 %, silver 50 %, gold all, never below one", () => {
    expect(achievementThresholds(1)).toEqual([1, 1, 1]);
    expect(achievementThresholds(4)).toEqual([1, 2, 4]);
    expect(achievementThresholds(775)).toEqual([194, 388, 775]);
    expect(achievementThresholds(0)).toEqual([0, 0, 0]);
  });
  it("counts the step reached", () => {
    expect(achievementStep(0, 8)).toBe(0);
    expect(achievementStep(2, 8)).toBe(1);
    expect(achievementStep(4, 8)).toBe(2);
    expect(achievementStep(8, 8)).toBe(3);
    expect(achievementStep(0, 0)).toBe(0);
  });
});

describe("the sets", () => {
  const e = (key: string, name: string): [string, PlantEntry] => [key, plantEntry(key, name)!];
  const entries = new Map([
    e("codex_ent_stratum_01_a", "Stratum Excutitus - Teal"),
    e("codex_ent_stratum_01_b", "Stratum Excutitus - Green"),
    e("codex_ent_fonticulus_05_m", "Fonticulua Fluctus - Amethyst"),
    e("codex_ent_sphere", "Luteolum Anemone"),
  ]);
  const tiers: Record<string, "common" | "rare" | "legendary"> = {
    codex_ent_stratum_01_a: "common",
    codex_ent_stratum_01_b: "common",
    codex_ent_fonticulus_05_m: "rare",
    codex_ent_sphere: "legendary",
  };
  const build = (done: Map<string, string>) =>
    buildAchievementSets({
      entries,
      regions: [
        {
          name: "The Veils",
          key: "veils",
          entries: new Set(["codex_ent_stratum_01_a", "codex_ent_fonticulus_05_m", "codex_ent_sphere"]),
        },
        { name: "Inner Orion Spur", key: "innerorionspur", entries: new Set(["codex_ent_stratum_01_b"]) },
      ],
      done,
      names: { galaxy: "End Game" },
      galaxyTier: (k) => tiers[k] ?? null,
      // The anemone record in The Veils is below its region limit: not found there.
      regionTier: (region, k) =>
        region === "The Veils" && k === "codex_ent_sphere"
          ? { found: false }
          : { found: true, tier: tiers[k] },
    });

  it("cuts galaxy, genus, rarity and region sets, named as he chose", () => {
    const sets = build(new Map());
    const ids = sets.map((s) => s.id);
    expect(sets[0]).toMatchObject({ id: "galaxy", name: "End Game" });
    expect(sets[0]!.entries).toHaveLength(4);
    expect(ids).toContain("galaxy:genus:stratum");
    expect(ids).toContain("galaxy:tier:legendary");
    expect(ids).toContain("region:veils");
    expect(ids).toContain("region:veils:genus:fonticulua");
    expect(ids).toContain("region:veils:tier:rare");
    expect(sets.find((s) => s.id === "region:veils:genus:fonticulua")!.name).toBe("Fonticulua — The Veils");
  });

  it("leaves a variant not found in a region out of that region's sets", () => {
    const veils = build(new Map()).find((s) => s.id === "region:veils")!;
    expect(veils.entries).not.toContain("codex_ent_sphere");
  });

  it("…unless the commander completed it there, which is found by definition", () => {
    const veils = build(new Map([["veils|codex_ent_sphere", "2026-09-27T00:00:00Z"]])).find(
      (s) => s.id === "region:veils",
    )!;
    expect(veils.entries).toContain("codex_ent_sphere");
  });

  it("counts a region set only in its region, a galaxy set anywhere", () => {
    const done = new Map([["innerorionspur|codex_ent_stratum_01_a", "2026-09-27T00:00:00Z"]]);
    const sets = build(done);
    const p = achievementProgress(done);
    const galaxy = achievementDto(
      sets.find((s) => s.id === "galaxy:genus:stratum")!,
      p,
    );
    const veils = achievementDto(
      sets.find((s) => s.id === "region:veils:genus:stratum")!,
      p,
    );
    expect(galaxy).toMatchObject({ done: 1, total: 2, step: 2 });
    expect(veils).toMatchObject({ done: 0, total: 1, step: 0 });
  });
});

describe("the non-exobiology sets (2026-09-28)", () => {
  const entries = new Map([
    ["codex_ent_stratum_01_a", plantEntry("codex_ent_stratum_01_a", "Stratum Excutitus - Teal")!],
    ["codex_ent_fonticulus_05_m", plantEntry("codex_ent_fonticulus_05_m", "Fonticulua Fluctus - Amethyst")!],
  ]);
  const tiers: Record<string, "common" | "rare"> = {
    codex_ent_stratum_01_a: "common",
    codex_ent_fonticulus_05_m: "rare",
  };
  const bodies = new Set([
    "codex_ent_black_holes",
    "codex_ent_neutron_stars",
    "codex_ent_da_type",
    "codex_ent_dab_type",
    "codex_ent_wn_type",
    "codex_ent_earth_likes",
    "codex_ent_standard_water_worlds",
    "codex_ent_green_giant_with_water_life",
    "codex_ent_a_type",
  ]);
  const build = (pois: Map<string, { key: string; label: string; hint: string }[]> | null) =>
    buildAchievementSets({
      entries,
      regions: [{ name: "The Veils", key: "veils", entries: new Set(entries.keys()) }],
      done: new Map(),
      galaxyTier: (k) => tiers[k] ?? null,
      regionTier: (_r, k) => ({ found: true, tier: tiers[k] }),
      regionBodies: new Map([["veils", bodies]]),
      regionPois: pois,
    });

  it("groups star and world codex entries into their classes, any subclass counting", () => {
    const stars = groupCodexKeys(STAR_GROUPS, bodies);
    expect(stars.map((g) => g.key)).toEqual(["blackhole", "neutron", "whitedwarf", "wolfrayet"]);
    expect(stars.find((g) => g.key === "whitedwarf")!.anyOf).toEqual([
      "codex_ent_da_type",
      "codex_ent_dab_type",
    ]);
    const worlds = groupCodexKeys(WORLD_GROUPS, bodies);
    expect(worlds.map((g) => g.key)).toEqual(["earthlike", "waterworld", "gglwater", "green"]);
  });

  it("a star class counts once any of its codex entries is logged in the region", () => {
    const set = build(null).find((s) => s.id === "region:veils:stars")!;
    const p = achievementProgress(
      new Map(),
      new Set(["veils|codex_ent_dab_type", "innerorionspur|codex_ent_black_holes"]),
    );
    expect(achievementDto(set, p)).toMatchObject({ done: 1, total: 4 });
  });

  it("geology and space-borne phenomena: one slot per codex entry found in the region (2026-09-30)", () => {
    const sets = buildAchievementSets({
      entries,
      regions: [{ name: "The Veils", key: "veils", entries: new Set(entries.keys()) }],
      done: new Map(),
      galaxyTier: (k) => tiers[k] ?? null,
      regionTier: (_r, k) => ({ found: true, tier: tiers[k] }),
      regionOther: new Map([
        [
          "veils",
          [
            { key: "codex_ent_icefumarole_ammoniageysers", name: "Ammonia Ice Fumarole" },
            { key: "codex_ent_lava_spout_silicatemagma", name: "Silicate Magma Lava Spout" },
            { key: "codex_ent_gas_clds_light", name: "Proto-Lagrange Cloud" },
            { key: "codex_ent_s_seed_sdtp01_bl", name: "Caeruleum peduncle Pod" },
            { key: "codex_ent_thargoid_tower", name: "Thargoid tower" },
          ],
        ],
      ]),
    });
    const geo = sets.find((s) => s.id === "region:veils:geology")!;
    expect(geo).toMatchObject({ kind: "regionGeology", source: "codex", name: "Geology — The Veils" });
    expect(geo.groups!.map((g) => g.label)).toEqual(["Ammonia Ice Fumarole", "Silicate Magma Lava Spout"]);
    const space = sets.find((s) => s.id === "region:veils:space")!;
    expect(space.groups!.map((g) => g.label)).toEqual(["Caeruleum peduncle Pod", "Proto-Lagrange Cloud"]);
    const p = achievementProgress(new Map(), new Set(["veils|codex_ent_gas_clds_light"]));
    expect(achievementDto(space, p)).toMatchObject({ done: 1, total: 2 });
  });

  it("the sampler wants one plant of each tier found in the region", () => {
    const set = build(null).find((s) => s.id === "region:veils:sampler")!;
    expect(set.entries).toEqual(["common", "rare"]);
    const p = achievementProgress(new Map([["veils|codex_ent_fonticulus_05_m", "2026-09-28T00:00:00Z"]]));
    expect(achievementDto(set, p)).toMatchObject({ done: 1, total: 2, step: 2 });
  });

  it("sights wait for the POI download, then count a visit to the system", () => {
    const waiting = build(null).find((s) => s.id === "region:veils:sights")!;
    expect(waiting).toMatchObject({ needsPoi: true, entries: [] });
    const set = build(
      new Map([
        [
          "veils",
          [
            {
              key: systemNameKey("Col 69 Sector AB-C d1"),
              label: "Pretty nebula",
              hint: "Col 69 Sector AB-C d1 · Nebula",
            },
            { key: systemNameKey("Hen 2-333"), label: "Big star", hint: "Hen 2-333 · Star" },
          ],
        ],
      ]),
    ).find((s) => s.id === "region:veils:sights")!;
    const p = achievementProgress(new Map(), new Set(), new Set([systemNameKey("  HEN 2-333 ")]));
    expect(achievementDto(set, p)).toMatchObject({ done: 1, total: 2, needsPoi: true });
  });
});

describe("what the journal records", () => {
  const SYS = 2_041_459_972_099;
  const organic = (ScanType: string, ts: string): JournalLine =>
    ({
      timestamp: ts,
      event: "ScanOrganic",
      ScanType,
      Genus: "$Codex_Ent_Fungoids_Genus_Name;",
      Genus_Localised: "Fungoida",
      Species: "$Codex_Ent_Fungoids_01_Name;",
      Species_Localised: "Fungoida Setisis",
      Variant: "$Codex_Ent_Fungoids_01_Tellurium_Name;",
      Variant_Localised: "Fungoida Setisis - Yellow",
      SystemAddress: SYS,
      Body: 22,
    }) as unknown as JournalLine;
  const codex = (name: string, localised: string, ts: string): JournalLine =>
    ({
      timestamp: ts,
      event: "CodexEntry",
      Name: name,
      Name_Localised: localised,
      SubCategory: "$Codex_SubCategory_Organic_Structures;",
      Category: "$Codex_Category_Biology;",
      Category_Localised: "Biological and Geological",
      Region_Localised: "The Veils",
      System: "Prue Flyuae CH-C d59",
      SystemAddress: SYS,
      BodyID: 22,
    }) as unknown as JournalLine;

  const YELLOW = "veils|codex_ent_fungoids_01_tellurium";
  const yellow = (ts: string) => codex("$Codex_Ent_Fungoids_01_Tellurium_Name;", "Fungoida Setisis - Yellow", ts);

  it("a comp scan alone counts, for the region its codex line names", () => {
    const s = new GameStateStore();
    s.apply(yellow("2026-09-27T09:30:01Z"));
    expect([...s.achievementDone]).toEqual([[YELLOW, "2026-09-27T09:30:01Z"]]);
  });

  it("a sampled plant counts from the codex line of its first sample on, once", () => {
    const s = new GameStateStore();
    s.apply(organic("Log", "2026-09-27T09:30:01Z"));
    expect(s.achievementDone.size).toBe(0);
    s.apply(yellow("2026-09-27T09:30:01Z"));
    for (const t of ["Sample", "Sample", "Analyse"]) s.apply(organic(t, "2026-09-27T09:34:00Z"));
    expect([...s.achievementDone]).toEqual([[YELLOW, "2026-09-27T09:30:01Z"]]);
  });

  it("without a codex line of its own it counts on its third sample, where the system's other plant was", () => {
    const s = new GameStateStore();
    s.apply(codex("$Codex_Ent_Cone_Name;", "Bark Mounds", "2026-09-27T09:00:00Z"));
    for (const t of ["Log", "Sample", "Sample"]) s.apply(organic(t, "2026-09-27T09:32:00Z"));
    expect(s.achievementDone.has(YELLOW)).toBe(false);
    s.apply(organic("Analyse", "2026-09-27T09:34:00Z"));
    expect(s.achievementDone.get(YELLOW)).toBe("2026-09-27T09:34:00Z");
  });

  it("geology in the codex is no plant", () => {
    const s = new GameStateStore();
    s.apply(codex("$Codex_Ent_Fumarole_WaterGeysers_Name;", "Water Fumarole", "2026-09-27T09:30:01Z"));
    expect(s.achievementDone.size).toBe(0);
  });

  it("a legacy plant counts on its codex line alone", () => {
    const s = new GameStateStore();
    s.apply(
      codex("$Codex_Ent_SphereEFGH_02_Name;", "Prasinum Bioluminescent Anemone", "2026-09-27T10:00:00Z"),
    );
    expect(s.achievementDone.has("veils|codex_ent_sphereefgh_02")).toBe(true);
  });

  it("survives the journal cache", () => {
    const s = new GameStateStore();
    s.apply(codex("$Codex_Ent_Cone_Name;", "Bark Mounds", "2026-09-27T10:00:00Z"));
    const t = new GameStateStore();
    expect(t.hydrateJournalMergePayload(s.serializeJournalMergePayload())).toBe(true);
    expect([...t.achievementDone]).toEqual([...s.achievementDone]);
  });
});

describe("counting a set", () => {
  const region = { name: "Inner Orion Spur", key: "inner orion spur" };
  const p = achievementProgress(
    new Map([["inner orion spur|a", "2026-01-02T00:00:00Z"], ["the veils|b", "2026-01-01T00:00:00Z"]]),
    new Set(["inner orion spur|star_o", "the veils|star_b"]),
    new Set(["sol"]),
  );
  const base = { id: "x", kind: "galaxy" as const, name: "X" };
  it("is one more for each slot done, whatever the progress is read from", () => {
    const sets = [
      { ...base, entries: ["a", "b", "c"] },
      { ...base, region, entries: ["a", "b", "c"] },
      { ...base, region, source: "codex" as const, entries: ["o", "b", "none"], groups: [{ key: "o", anyOf: ["star_x", "star_o"] }, { key: "b", anyOf: ["star_b"] }] },
      { ...base, source: "codex" as const, entries: ["star_o"] },
      { ...base, region, source: "visit" as const, entries: ["sol", "colonia"] },
    ] as unknown as Parameters<typeof doneCount>[0][];
    expect(sets.map((s) => doneCount(s, p))).toEqual([2, 1, 1, 0, 1]);
    for (const s of sets) expect(doneCount(s, p)).toBe(s.entries.filter((k) => isEntryDone(s, k, p)).length);
  });

  it("knows the systems visited after a jump, a re-read in another order and a new name", () => {
    const store = new GameStateStore();
    const visited = () => [...progressOf(store).visited].sort();
    store.rememberVisitedSystem("Sol", 1);
    expect(visited()).toEqual(["sol"]);
    store.rememberVisitedSystem("Sag  A*", 2);
    expect(visited()).toEqual(["sag a*", "sol"]);
    store.visitedSystems.clear();
    for (const [n, id] of [["Colonia", 3], ["Sag  A*", 2], ["Sol", 1]] as const) store.rememberVisitedSystem(n, id);
    expect(visited()).toEqual(["colonia", "sag a*", "sol"]);
    store.rememberVisitedSystem("Colonia Prime", 3);
    expect(visited()).toEqual(["colonia prime", "sag a*", "sol"]);
    store.visitedSystems.clear();
    expect(visited()).toEqual([]);
  });
});
