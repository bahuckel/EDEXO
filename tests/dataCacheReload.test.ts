/**
 * "Refresh exomastery" has to actually refresh everything.
 *
 * The launcher button promises one thing: what is on disk under `data/` is what the app is now
 * using. It keeps that promise by clearing every module-level cache — and the list of caches is
 * maintained by hand, so it goes stale the moment somebody memoises a new file and does not think
 * of the button. That is exactly what happened over one session: the ED-DSN colour tables, the
 * photo-credits manifest and the region × species table were all added with caches and none of
 * them was on the list, so editing those files and pressing Refresh did nothing, silently.
 *
 * These tests pin the two halves of that: each cache can be dropped, and dropping it really does
 * send the next read back to disk rather than to a memo.
 */
import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearEddsnColourVariantsCache,
  colourVariantRuleFor,
  setEddsnColourVariantsForTests,
} from "../src/server/eddsnColourVariants.js";
import {
  clearPhotoCreditsCache,
  photoContributorFor,
  setPhotoCreditsForTests,
} from "../src/server/photoCredits.js";
import {
  clearRegionSpeciesCache,
  regionalPresence,
  setRegionSpeciesForTests,
} from "../src/server/regionSpeciesData.js";

const roots: string[] = [];

function rootWith(relativePath: string, body: unknown): string {
  const root = mkdtempSync(join(tmpdir(), "edexo-reload-"));
  roots.push(root);
  const file = join(root, relativePath);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(body), "utf8");
  return root;
}

afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  clearEddsnColourVariantsCache();
  clearPhotoCreditsCache();
  clearRegionSpeciesCache();
});

describe("the colour-variant tables", () => {
  it("re-read the file after the cache is cleared", () => {
    const root = rootWith("data/species/eddsn-colour-variants.json", {
      bySpecies: { "bacterium aurasus": { source: "star", map: { A: "Lime" } } },
    });
    expect(colourVariantRuleFor(root, "bacterium", "Bacterium Aurasus")?.map.A).toBe("Lime");

    // Something else poisons the cache — which is what a stale memo is, from the caller's side.
    setEddsnColourVariantsForTests(null);
    expect(colourVariantRuleFor(root, "bacterium", "Bacterium Aurasus")).toBeNull();

    clearEddsnColourVariantsCache();
    expect(colourVariantRuleFor(root, "bacterium", "Bacterium Aurasus")?.map.A).toBe("Lime");
  });
});

describe("the photo-credits manifest", () => {
  it("re-reads the file after the cache is cleared", () => {
    const root = rootWith("data/species/photo-credits.json", {
      contributors: { falrenica: { name: "CMDR FALrenica" } },
      byFile: { "Bacterium-aurasus-Lime.jpg": "falrenica" },
    });
    expect(photoContributorFor(root, "Bacterium-aurasus-Lime.jpg")?.name).toBe("CMDR FALrenica");

    setPhotoCreditsForTests(null);
    expect(photoContributorFor(root, "Bacterium-aurasus-Lime.jpg")).toBeNull();

    clearPhotoCreditsCache();
    expect(photoContributorFor(root, "Bacterium-aurasus-Lime.jpg")?.name).toBe("CMDR FALrenica");
  });
});

describe("the region × species table", () => {
  const table = {
    regions: {
      "7": { name: "Inner Orion Spur", bioSystems: 100000, species: { stratum_stratum_tectonicas: 9000 } },
    },
    speciesIds: ["stratum_stratum_tectonicas"],
  };

  it("re-reads the file after the cache is cleared", () => {
    const root = rootWith("data/exomastery/region-species.json", table);
    expect(regionalPresence(root, 7, "stratum_stratum_tectonicas")?.regionName).toBe("Inner Orion Spur");

    setRegionSpeciesForTests(null);
    expect(regionalPresence(root, 7, "stratum_stratum_tectonicas")).toBeNull();

    clearRegionSpeciesCache();
    expect(regionalPresence(root, 7, "stratum_stratum_tectonicas")?.regionName).toBe("Inner Orion Spur");
  });

  it("drops the derived vocabulary with the file, not just the file", () => {
    const root = rootWith("data/exomastery/region-species.json", table);
    // Prime both the file cache and the vocabulary built from it.
    expect(regionalPresence(root, 7, "stratum_stratum_tectonicas")).not.toBeNull();
    // A vocabulary that outlived its file would answer "unknown" for a species the new file names.
    clearRegionSpeciesCache();
    const verdict = regionalPresence(root, 7, "stratum_stratum_tectonicas");
    expect(verdict?.presence).not.toBe("unknown");
  });
});

/**
 * Marks written before the body name came from Status.json.
 *
 * `ScanOrganic` has no `BodyName`, so the old derivation produced `"body 22"` — a string nothing
 * else in the app uses, which meant a recorded plant could never match the surface it was taken on.
 * The position is unrecoverable, so those marks are repaired rather than dropped: the name is
 * cleared and the radar falls back to the body key, which was always correct.
 */
describe("surface marks written by an older build", () => {
  it("clears a placeholder body name instead of discarding the position", async () => {
    /*
      Into a temp directory, never the real one. `resolveSurfaceMarksPath` is derived from the user
      data dir, and this file holds positions that nothing can recreate — a test that writes over a
      commander's own marks destroys data, which is exactly what happened once before this guard.
    */
    const previous = process.env.EDEXO_USER_DATA_DIR;
    const dir = mkdtempSync(join(tmpdir(), "edexo-marks-"));
    roots.push(dir);
    process.env.EDEXO_USER_DATA_DIR = dir;
    const { resetInstallPathCache } = await import("../src/server/paths.js");
    resetInstallPathCache();
    const { loadSurfaceMarks, saveSurfaceMarks } = await import("../src/server/surfaceMarksFile.js");
    saveSurfaceMarks({
      formatVersion: 1,
      samples: [
        {
          bodyKey: "1:22",
          bodyNameNorm: "body 22",
          latDeg: 1,
          lonDeg: 2,
          label: "Bacterium Acies",
          atIso: "x",
        },
        {
          bodyKey: "1:23",
          bodyNameNorm: "smojai uj-f b13-0 b 4",
          latDeg: 3,
          lonDeg: 4,
          label: "Keep",
          atIso: "y",
        },
      ],
      ship: null,
    });
    const back = loadSurfaceMarks();
    expect(back.samples).toHaveLength(2);
    expect(back.samples[0]!.bodyNameNorm).toBe("");
    // The coordinates are the irreplaceable part and must survive the repair untouched.
    expect(back.samples[0]!.latDeg).toBe(1);
    expect(back.samples[1]!.bodyNameNorm).toBe("smojai uj-f b13-0 b 4");

    if (previous === undefined) delete process.env.EDEXO_USER_DATA_DIR;
    else process.env.EDEXO_USER_DATA_DIR = previous;
    resetInstallPathCache();
  });
});

describe("the species split tables", () => {
  it("re-read the file after the cache is cleared, and Refresh exomastery clears them", async () => {
    const { clearSpeciesSplitCache, speciesSplitGenera } = await import("../src/server/speciesSplit.js");
    const table = (genus: string) => ({
      formatVersion: 1,
      log10: [],
      categories: {},
      edges: {},
      genera: { [genus]: {} },
    });
    const root = rootWith("data/exomastery/species-split.json", table("Stratum"));
    clearSpeciesSplitCache();
    expect(speciesSplitGenera(root)).toEqual(["Stratum"]);
    writeFileSync(join(root, "data/exomastery/species-split.json"), JSON.stringify(table("Clypeus")), "utf8");
    // Still the memo until it is cleared.
    expect(speciesSplitGenera(root)).toEqual(["Stratum"]);
    clearSpeciesSplitCache();
    expect(speciesSplitGenera(root)).toEqual(["Clypeus"]);
    clearSpeciesSplitCache();

    // The launcher button's list (speciesCacheReload.ts reloadSpeciesDerivedCaches; in edexoBootstrap.ts
    // until audit 2026-10-22) includes it.
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(join(__dirname, "../src/server/speciesCacheReload.ts"), "utf8");
    const at = src.indexOf("function reloadSpeciesDerivedCaches");
    expect(at).toBeGreaterThanOrEqual(0);
    const body = src.slice(at);
    expect(body).toContain("clearSpeciesSplitCache()");
  });
});

// Code review B10 (2026-10-14): these kept the old table until a restart.
describe("the genus chances, the Brain Tree / Tubers split and the ranking's tables", () => {
  it("are on Refresh exomastery's list", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(join(__dirname, "../src/server/speciesCacheReload.ts"), "utf8");
    const at = src.indexOf("function reloadSpeciesDerivedCaches");
    expect(at).toBeGreaterThanOrEqual(0);
    const body = src.slice(at);
    for (const call of [
      "clearGenusPriorCache()",
      "resetGenusBodySplitCache()",
      "clearLikelihoodDataCache()",
      "clearHostStarObservationsCache()",
    ]) {
      expect(body, call).toContain(call);
    }
  });

  it("re-read the genus limits after the clear", async () => {
    const { clearGenusPriorCache, genusPriorFor } = await import("../src/server/genusPrior.js");
    const cell = (p: Record<string, number>) => ({
      formatVersion: 1,
      min: 1,
      cells: { "L5|1": { n: 10, p } },
    });
    const root = rootWith("data/exomastery/genus-prior.json", cell({ bacter: 1 }));
    clearGenusPriorCache();
    const scan = {
      PlanetClass: "Rocky body",
      SurfaceTemperature: 200,
      AtmosphereType: "None",
      Volcanism: "",
    } as never;
    expect(genusPriorFor(root, scan, 1, "K")?.p.bacter).toBe(1);
    writeFileSync(
      join(root, "data/exomastery/genus-prior.json"),
      JSON.stringify(cell({ bacter: 0.5 })),
      "utf8",
    );
    expect(genusPriorFor(root, scan, 1, "K")?.p.bacter).toBe(1);
    clearGenusPriorCache();
    expect(genusPriorFor(root, scan, 1, "K")?.p.bacter).toBe(0.5);
    clearGenusPriorCache();
  });
});

// Review 2026-11-07: three exported clearers (firm edges, chance calibration, recalibration) were called by nothing,
// so Refresh exomastery left them on the old files. Every `clear…Cache` the server exports is on the list now, or
// named here with the reason it is not species data.
describe("Refresh exomastery's list", () => {
  const NOT_SPECIES_DATA: Record<string, string> = {
    clearBioBodiesCache: "galaxy bio-bodies file (galaxy idle release)",
    clearBioIndexCache: "galaxy bio-index file (galaxy idle release)",
    clearCollectionFocusCache: "the commander's collection config",
    clearFirstDiscoveryBacklogCache: "the commander's journal backlog (test seam)",
    clearGalaxyCatalogueCache: "galaxy value search over the downloaded index",
    clearPredictedCache: "predicted neutron stars from the boxel facts download (cleared with it, galaxy idle release)",
    clearSharedExomasteryCache: "cleared first by reloadExomastery (edexoBootstrap.ts)",
    clearStatisticsCache: "the commander's journal statistics",
    clearVisitedImportCache: "the commander's visited-stars import",
  };

  it("holds every exported cache clearer of the server, or names why not", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const dir = join(__dirname, "../src/server");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (n.endsWith(".ts")) files.push(p);
      }
    };
    walk(dir);
    const clearers = new Set<string>();
    for (const f of files)
      for (const m of readFileSync(f, "utf8").matchAll(/export function (clear[A-Za-z]*Cache)\b/g)) clearers.add(m[1]!);
    const src = readFileSync(join(dir, "speciesCacheReload.ts"), "utf8");
    const body = src.slice(src.indexOf("function reloadSpeciesDerivedCaches"));
    const missing = [...clearers].filter((c) => !body.includes(`${c}()`) && !(c in NOT_SPECIES_DATA)).sort();
    expect(missing).toEqual([]);
    // The list ends by dropping the predictions ranked with the old tables.
    expect(body).toContain("dropSpeciesComputed()");
  });
});

/*
  Review 2026-11-10 §5: the list was kept by hand and missed a cache a fourth time (genus co-occurrence, colour rarity).
  Any module under src/server that reads data/exomastery, data/species or data/codex and keeps something at module
  level must have a clear / reset / drop function that the button's list calls, or be named below with its reason.
*/
describe("every cache of a refreshed data file", () => {
  const NOT_DATA: Record<string, string> = {
    "paths.ts": "the install's folders, not a data file",
    "routes/galaxyDataRoutes.ts": "a WeakMap keyed by the species database: a reload makes a new key",
    "edexoApiFronts.ts": "EDEXO-API's front list (\"species\" is a front's name), not a data file",
    "edexoApiRemoteSystem.ts": "its kept answers are EDEXO-API's for a minute; the English names are read through journalEnglish.ts",
    "journalLog.ts": "the Session log's wording (\"species\" is a word in a row) and the journal files' spans, not a data file",
  };

  it("is cleared by Refresh exomastery", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const serverDir = join(__dirname, "../src/server");
    const reload = readFileSync(join(serverDir, "speciesCacheReload.ts"), "utf8");
    const listed = reload.slice(reload.indexOf("function reloadSpeciesDerivedCaches"));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith(".ts")) files.push(p);
      }
    };
    walk(serverDir);
    const missing: string[] = [];
    for (const file of files) {
      const rel = file.slice(serverDir.length + 1).replace(/\\/g, "/");
      if (rel === "speciesCacheReload.ts" || rel in NOT_DATA) continue;
      const src = readFileSync(file, "utf8");
      const readsData = /"data", "(exomastery|species|codex)"|data\/(exomastery|species|codex)\/|"(exomastery|species|codex)", "/.test(src);
      const keeps = /^let |^const [A-Za-z_]+ *(:[^=]*)?= *new (Map|WeakMap|Set)\b/m.test(src);
      if (!readsData || !keeps) continue;
      const clearers = [...src.matchAll(/export function ((?:clear|reset|drop)[A-Za-z]*)\(/g)].map((m) => m[1]!);
      if (!clearers.some((c) => listed.includes(`${c}()`))) missing.push(rel);
    }
    expect(missing).toEqual([]);
  });
});
