/**
 * Other commanders' biology from EDEXO-API (owner 2026-12-10: keep it): its species per body become the System card's
 * "logged by others", like Spansh's landmarks.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { edexoApiLoggedAsSpanshRecord, edexoApiSystemAsSpanshDump } from "../src/server/edexoApiRemoteSystem.js";
import { fetchRemoteSystem, loggedSpeciesFromSystem } from "../src/server/remoteSystems.js";
import { setLookupBackupEnabled } from "../src/server/lookupPolicy.js";
import type { GameEnglishNames } from "../src/server/journalEnglish.js";

const NAMES: GameEnglishNames = {
  game: new Map([
    ["codex_ent_shrubs_04_name", "Frutexa Flammasis"],
    ["codex_ent_bacterial_06_name", "Bacterium Alcyoneum"],
  ]),
  edsm: new Map([["codex_ent_cactoid_02_name", "Cactoida Lapis"]]),
};

const SYSTEM = {
  system: { id64: "10477373803", name: "Glyph Test", x: 1, y: 2, z: 3, bodies: 3, fssBodies: 3, updated: "2026-12-01T00:00:00.000Z" },
  bodies: [
    { bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", mass: 0.8, main: true },
    { bodyId: 3, name: "1", kind: 2, type: "High metal content world", landable: true, bio: 3, gravity: 0.3, temp: 180 },
    { bodyId: 4, name: "1 a", kind: 2, type: "Icy body", landable: true, gravity: 0.05, temp: 60 },
  ],
  bio: {
    "3": [
      { species: "$Codex_Ent_Shrubs_04_Name;", variant: "$Codex_Ent_Shrubs_04_F_Name;" },
      { species: "$Codex_Ent_Cactoid_02_Name;", variant: null },
      { species: "$Codex_Ent_Unknown_99_Name;", variant: null },
    ],
    "4": [{ species: "$Codex_Ent_Bacterial_06_Name;", variant: null }],
    // A body EDEXO-API has no row for: left out (no name to put it on).
    "9": [{ species: "$Codex_Ent_Bacterial_06_Name;", variant: null }],
  },
};

afterEach(() => vi.unstubAllEnvs());

describe("EDEXO-API's species per body", () => {
  it("become Spansh-style landmarks on the right bodies, in the game's English; unknown symbols and bodies left out", () => {
    const rec = edexoApiLoggedAsSpanshRecord("Glyph Test", SYSTEM.bodies, SYSTEM.bio, NAMES);
    expect(rec).toEqual({
      bodies: [
        {
          name: "Glyph Test 1",
          landmarks: [
            { type: "Frutexa", subtype: "Frutexa Flammasis", value: 1 },
            { type: "Cactoida", subtype: "Cactoida Lapis", value: 1 },
          ],
        },
        { name: "Glyph Test 1 a", landmarks: [{ type: "Bacterium", subtype: "Bacterium Alcyoneum", value: 1 }] },
      ],
    });
    expect(edexoApiLoggedAsSpanshRecord("Glyph Test", SYSTEM.bodies, undefined, NAMES)).toBeNull();
    expect(edexoApiLoggedAsSpanshRecord("Glyph Test", SYSTEM.bodies, SYSTEM.bio, null)).toBeNull();
  });

  it("names each species' genus as the journal does, never the first word (Fable review P1)", () => {
    const names: GameEnglishNames = {
      game: new Map([
        ["codex_ent_brancae_01_name", "Roseum Brain Tree"],
        ["codex_ent_tube_01_name", "Roseum Sinuous Tubers"],
        ["codex_ent_sphere_01_name", "Luteolum Anemone"],
        ["codex_ent_cone_name", "Bark Mounds"],
        ["codex_ent_vents_name", "Amphora Plant"],
        ["codex_ent_ground_struct_ice_name", "Crystalline Shards"],
        ["codex_ent_bacterial_06_name", "Bacterium Alcyoneum"],
      ]),
      edsm: new Map(),
    };
    const bio = { "3": [...names.game.keys()].map((k) => ({ species: `$${k};`, variant: null })) };
    const rec = edexoApiLoggedAsSpanshRecord("Glyph Test", SYSTEM.bodies, bio, names) as { bodies: { landmarks: { type: string; subtype: string }[] }[] };
    expect(Object.fromEntries(rec.bodies[0]!.landmarks.map((l) => [l.subtype, l.type]))).toEqual({
      "Roseum Brain Tree": "Brain Tree",
      "Roseum Sinuous Tubers": "Sinuous Tubers",
      "Luteolum Anemone": "Anemone",
      "Bark Mounds": "Bark Mounds",
      "Amphora Plant": "Amphora Plant",
      "Crystalline Shards": "Crystalline Shards",
      "Bacterium Alcyoneum": "Bacterium",
    });
    // The same rule for Spansh's own records.
    const logged = loggedSpeciesFromSystem({ bodies: [{ name: "X 1", landmarks: [{ type: "Roseum", subtype: "Roseum Brain Tree", value: 1 }] }] });
    expect(logged.byBodyName.get("X 1")).toEqual([{ genus: "Brain Tree", species: "Roseum Brain Tree" }]);
  });

  it("a system EDEXO-API answers lists them as logged by others", async () => {
    setLookupBackupEnabled(true);
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9"); // EDEXO-API counts as online: asked first
    const dump = edexoApiSystemAsSpanshDump(SYSTEM);
    // The converter reads the names the boot read; given here so the test does not depend on that.
    (dump as Record<string, unknown>).edexoLogged = edexoApiLoggedAsSpanshRecord("Glyph Test", SYSTEM.bodies, SYSTEM.bio, NAMES);
    const spansh = async () => new Response("{}", { status: 500 });
    const r = await fetchRemoteSystem(10477373803, "Glyph Test", spansh as unknown as typeof fetch, () => new Date("2026-12-10T00:00:00Z"), async () => dump);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byName = new Map(r.system.bio.map((b) => [b.bodyName, b.loggedSpecies.map((s) => s.species)]));
    expect(byName.get("Glyph Test 1")).toEqual(["Frutexa Flammasis", "Cactoida Lapis"]);
    expect(byName.get("Glyph Test 1 a")).toEqual(["Bacterium Alcyoneum"]);
  });
});
