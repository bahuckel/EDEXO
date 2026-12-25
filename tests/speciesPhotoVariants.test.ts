/**
 * A photograph of the variant the commander is actually going to find.
 *
 * Two things had to be true at once, and now both are: the app works out which colour a body will
 * grow, and the owner is photographing the variants one at a time. Without the pairing the card
 * shows *a* Bacterium vesicula, which is a different plant from the one waiting on the surface.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getProjectRoot } from "../src/server/paths.js";
import { loadSpeciesDatabaseFromTree } from "../src/server/speciesTreeLoader.js";
import { resolveSpeciesPhoto, clearSpeciesPhotoCache } from "../src/server/speciesPhotos.js";
import { photoContributorFor, clearPhotoCreditsCache } from "../src/server/photoCredits.js";
import type { SpeciesEntry } from "../src/shared/types.js";

const root = getProjectRoot();
const db = loadSpeciesDatabaseFromTree(root);
const find = (n: string): SpeciesEntry => {
  const e = db.species.find((x) => x.displayName.toLowerCase() === n.toLowerCase());
  if (!e) throw new Error(`no species entry for ${n}`);
  return e;
};

/** The contributed photographs by file name, read off the manifest: every other one is ED-DSN's. */
const contributed = new Set(
  Object.keys((JSON.parse(readFileSync(join(root, "data", "species", "photo-credits.json"), "utf8")) as { byFile: object }).byFile),
);
const fileOf = (url: string) => decodeURIComponent(url.split("?")[0]!.split("/").pop()!);

describe("colour-variant photographs", () => {
  it("finds every Bacterium vesicula variant the owner has photographed", () => {
    /*
      Read off the folder rather than frozen into a list. The batches keep coming -- Cyan arrived
      after this test was written and broke it -- and a test that fails whenever the owner takes
      another photograph is testing the photographs, not the code that finds them.
    */
    const dir = join(root, "data", "species", "bacterium", "bacterium_photos");
    const onDisk = readdirSync(dir)
      .map((f) => /^Bacterium-vesicula-(.+)\.(png|jpe?g|webp)$/i.exec(f)?.[1])
      .filter((c): c is string => !!c)
      .sort();
    expect(onDisk.length, "the owner has photographed some vesicula variants").toBeGreaterThan(1);
    const p = resolveSpeciesPhoto(find("Bacterium vesicula"), root);
    expect(p.photoVariants.map((v) => v.colour).sort()).toEqual(onDisk);
  });

  it("shows the commander's own photographs and retires ED-DSN's of that species", () => {
    /*
      This reverses what the variants originally did. They used to join the gallery and leave the
      shipped image as the primary; the owner asked for the opposite once he had photographed enough
      of them himself — "remove ED-DSN photos for every Genus+Species I have photographed". He walked
      to the plant and took the picture; ED-DSN's of the same species is redundant beside it, and
      misleading when the two are different colour variants.
    */
    const p = resolveSpeciesPhoto(find("Bacterium vesicula"), root);
    // One of the owner's own, whichever colours he has: never the shipped single image.
    expect(p.photoVariants.some((v) => v.url === p.photoUrl)).toBe(true);
    expect(p.photoUrls.some((u) => /Bacterium-vesicula\.(png|jpe?g|webp)/i.test(u))).toBe(false);
    expect(p.photoUrls).toContain(p.photoUrl);
    for (const v of p.photoVariants) expect(p.photoUrls).toContain(v.url);
  });

  it("says nothing about a species nobody has photographed by variant", () => {
    // Whichever species still show ED-DSN's photograph: each batch leaves fewer of them.
    for (const e of db.species) {
      const p = resolveSpeciesPhoto(e, root);
      if (p.photoUrl && !contributed.has(fileOf(p.photoUrl))) expect(p.photoVariants, e.displayName).toEqual([]);
    }
  });

  it("does not read a number or a stray suffix as a colour", () => {
    // `Aleoida-arcus-2.png` is a second photograph, not an "Arcus 2" variant.
    for (const e of db.species) {
      for (const v of resolveSpeciesPhoto(e, root).photoVariants) {
        expect(v.colour, `${e.displayName} → ${v.url}`).toMatch(/^[A-Z][a-z]+$/);
      }
    }
  });
});

describe("who took the photograph", () => {
  it("credits the owner's own images to him, not to ED-DSN", () => {
    const p = resolveSpeciesPhoto(find("Stratum tectonicas"), root);
    const variant = p.photoVariants[0]!;
    expect(p.photoCreditByUrl?.[variant.url]?.name).toContain("FALrenica");
  });

  it("leaves the shipped images on the standing ED-DSN credit", () => {
    /*
      Absent, not "ED-DSN": the default lives in one place and only the exceptions travel. Every photograph shown is
      looked at, so no species has to be named that may have a contributed one tomorrow.
    */
    let shown = 0;
    for (const e of db.species) {
      const p = resolveSpeciesPhoto(e, root);
      for (const u of p.photoUrls) {
        shown++;
        expect(p.photoCreditByUrl?.[u] != null, `${e.displayName}: ${fileOf(u)}`).toBe(contributed.has(fileOf(u)));
      }
    }
    expect(shown).toBeGreaterThan(200);
    expect(photoContributorFor(root, "Bacterium-vesicula.png")).toBeNull();
  });

  it("credits every file the importer recorded", () => {
    expect(photoContributorFor(root, "Bacterium-vesicula-Lime.jpg")?.name).toContain("Bahuckel");
  });
});

/**
 * A photograph the commander took retires ED-DSN's of the same species.
 *
 * His report: he photographed Bacterium Bullaris and still saw ED-DSN's picture and credit. He
 * walked to that plant; showing somebody else's photograph of the same species beside his is
 * redundant at best, and misleading when the two are different colour variants.
 */
describe("a species the commander has photographed", () => {
  it("shows only his photographs, not ED-DSN's of the same species", () => {
    const root = mkdtempSync(join(tmpdir(), "edexo-photos-"));
    try {
      const dir = join(root, "data", "species", "bacterium", "bacterium_photos");
      mkdirSync(dir, { recursive: true });
      // ED-DSN's, under the plain species name, and his, named with the colour.
      writeFileSync(join(dir, "Bacterium-bullaris.png"), "x");
      writeFileSync(join(dir, "Bacterium-bullaris-Lime.jpg"), "x");
      mkdirSync(join(root, "data", "species"), { recursive: true });
      writeFileSync(
        join(root, "data", "species", "photo-credits.json"),
        JSON.stringify({
          contributors: { falrenica: { name: "Bahuckel — CMDR FALrenica" } },
          byFile: { "Bacterium-bullaris-Lime.jpg": "falrenica" },
        }),
      );
      clearPhotoCreditsCache();
      clearSpeciesPhotoCache();

      const resolved = resolveSpeciesPhoto(
        {
          id: "bacterium_bacterium_bullaris",
          displayName: "Bacterium Bullaris",
          genus: "Bacterium",
          genusDataDir: "bacterium",
        } as never,
        root,
      );

      expect(resolved.photoUrls.some((u) => u.includes("Bacterium-bullaris-Lime"))).toBe(true);
      // The whole point: ED-DSN's picture of this species is gone, not merely demoted.
      expect(resolved.photoUrls.some((u) => /Bacterium-bullaris\.png/i.test(u))).toBe(false);
      // And the credit that travels with it is his.
      expect(Object.values(resolved.photoCreditByUrl ?? {})[0]?.name).toContain("FALrenica");
    } finally {
      rmSync(root, { recursive: true, force: true });
      clearPhotoCreditsCache();
      clearSpeciesPhotoCache();
    }
  });
});

/**
 * A second photographer, and the one mistake this area cannot make.
 *
 * CMDR PhoEniXDFA of the owner's clan contributed two photographs. They are not the owner's, they
 * are not ED-DSN's, and crediting them to either would be a false attribution of somebody's work —
 * which `NOTICE.md` exists to prevent and `photo-credits.json` exists to record.
 *
 * Fungoida setisis is the case worth pinning: three photographs, two of them the owner's and one
 * his, in one gallery. A credit that is right per *species* rather than per *file* passes every
 * other test and fails this one.
 */
describe("a photograph contributed by somebody else", () => {
  it("credits each file to whoever took it, inside one species", () => {
    clearPhotoCreditsCache();
    expect(photoContributorFor(root, "Fungoida-setisis-Yellow.jpg")?.name).toBe("Bahuckel — CMDR PhoEniXDFA");
    expect(photoContributorFor(root, "Fungoida-setisis-Orange.jpg")?.name).toBe("Bahuckel — CMDR FALrenica");
    expect(photoContributorFor(root, "Aleoida-spica-Emerald.jpg")?.name).toBe("Bahuckel — CMDR PhoEniXDFA");
    /*
      Cactoida peperatis is the one the owner noticed missing, and the reason is worth keeping: his
      Teal was imported in one batch and PhoEniXDFA's Amethyst arrived in the next. The species now
      holds three photographs by two commanders, so a credit resolved per species rather than per
      file would put his name on two of somebody else's pictures.
    */
    expect(photoContributorFor(root, "Cactoida-peperatis-Amethyst.jpg")?.name).toBe(
      "Bahuckel — CMDR PhoEniXDFA",
    );
    expect(photoContributorFor(root, "Cactoida-peperatis-Teal.jpg")?.name).toBe("Bahuckel — CMDR FALrenica");
  });

  it("shows every variant of a species two commanders photographed", () => {
    clearSpeciesPhotoCache();
    clearPhotoCreditsCache();
    const r = resolveSpeciesPhoto(find("Cactoida Peperatis"), root);
    expect((r.photoVariants ?? []).map((v) => v.colour).sort()).toEqual(["Amethyst", "Green", "Teal", "Yellow"]);
  });

  it("carries the right name onto every photo of a mixed gallery", () => {
    clearSpeciesPhotoCache();
    clearPhotoCreditsCache();
    const r = resolveSpeciesPhoto(find("Fungoida Setisis"), root);
    const byName = Object.fromEntries(
      Object.entries(r.photoCreditByUrl ?? {}).map(([url, c]) => [url.split("/").pop(), c.name]),
    );
    expect(byName["Fungoida-setisis-Yellow.jpg"]).toBe("Bahuckel — CMDR PhoEniXDFA");
    expect(byName["Fungoida-setisis-White.jpg"]).toBe("Bahuckel — CMDR FALrenica");
  });

  it("leaves an ED-DSN photograph uncredited, which is how the standing credit applies", () => {
    clearPhotoCreditsCache();
    // Absent from the manifest means ED-DSN's — the default that keeps every unlisted image correct.
    expect(photoContributorFor(root, "Aleoida-arcus.jpg")).toBeNull();
  });
});

describe("a group's photographs", () => {
  it("carry the group's own name (By Stellar Exobiologists Guild)", () => {
    expect(photoContributorFor(root, "Bark-Mounds-2.jpg")?.name).toBe("The Stellar Exobiologists Guild");
    const p = resolveSpeciesPhoto(find("Bacterium nebulus"), root);
    // Orange is the owner's (2026-12-04): a variant beside the guild's two keeps its own credit.
    expect(p.photoVariants.map((v) => v.colour)).toEqual(["Cobalt", "Magenta", "Orange"]);
    expect(p.photoCreditByUrl?.[p.photoUrl]?.name).toBe("The Stellar Exobiologists Guild");
    expect(photoContributorFor(root, "Bacterium-nebulus-Orange.jpg")?.name).toBe("Bahuckel — CMDR FALrenica");
  });
});

describe("the owner's Concha biconcavis Orange (2026-12-14)", () => {
  it("replaces ED-DSN's photograph of the species, with his credit", () => {
    clearPhotoCreditsCache();
    const p = resolveSpeciesPhoto(find("Concha biconcavis"), root);
    expect(p.photoVariants.map((v) => v.colour)).toEqual(["Orange"]);
    expect(p.photoUrl).toContain("Concha-biconcavis-Orange");
    expect(p.photoCreditByUrl?.[p.photoUrl]?.name).toBe("Bahuckel — CMDR FALrenica");
  });
});

describe("the owner's Fonticulua segmentatus Maroon (2026-12-05)", () => {
  it("replaces ED-DSN's photograph of the species, with his credit", () => {
    clearPhotoCreditsCache();
    const p = resolveSpeciesPhoto(find("Fonticulua segmentatus"), root);
    expect(p.photoVariants.map((v) => v.colour)).toEqual(["Maroon"]);
    expect(p.photoUrl).toContain("Fonticulua-segmentatus-Maroon");
    expect(p.photoCreditByUrl?.[p.photoUrl]?.name).toBe("Bahuckel — CMDR FALrenica");
    expect(p.photoUrls.some((u) => /Fonticulua-segmentatus\.(jpg|webp)/.test(u))).toBe(false);
  });
});

describe("a commander of another squadron (By CMDR Nimblor [TSEG], owner 2026-11-02)", () => {
  it("is credited with the squadron tag and without the clan prefix", () => {
    clearPhotoCreditsCache();
    expect(photoContributorFor(root, "Osseus-discus-White.jpg")?.name).toBe("CMDR Nimblor [TSEG]");
    const p = resolveSpeciesPhoto(find("Fungoida stabitis"), root);
    const blue = p.photoVariants.find((v) => v.colour === "Blue");
    expect(blue && p.photoCreditByUrl?.[blue.url]?.name).toBe("CMDR Nimblor [TSEG]");
  });

  it("keeps his second shot of a colour beside the owner's, each under its own name", () => {
    const p = resolveSpeciesPhoto(find("Bacterium cerbrus"), root);
    const limes = p.photoVariants.filter((v) => v.colour === "Lime");
    expect(limes.map((v) => p.photoCreditByUrl?.[v.url]?.name).sort()).toEqual(["Bahuckel — CMDR FALrenica", "CMDR Nimblor [TSEG]"]);
  });
});
