/**
 * The shopping list's known farm sites (materialSites.ts, data/engineering/material-sites.json; owner 2026-12-13):
 * every symbol in the table and in the High Grade Emissions rules is a material the app knows, the sites have
 * coordinates, and the nearest are picked with a confirmed site ahead of an unconfirmed one nearly as near.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadMaterialSites, nearestMaterialSites, type MaterialSite } from "../src/server/materialSites";
import { HGE, shortSite } from "../src/client/engineering/MaterialSites";

const root = path.join(__dirname, "..");
const known = (JSON.parse(readFileSync(path.join(root, "data", "engineering", "engineering.json"), "utf8")) as { materials: Record<string, { kind: string }> }).materials;

const site = (name: string, coords: [number, number, number], materials: string[], unconfirmed: string[] = []): MaterialSite => ({
  site: name,
  type: "test",
  system: name,
  body: null,
  coords,
  materials,
  unconfirmed,
  how: "",
});

describe("known material sites", () => {
  it("ships a table whose every material the app knows, with coordinates", () => {
    const sites = loadMaterialSites();
    expect(sites.length).toBeGreaterThanOrEqual(30);
    for (const s of sites) {
      expect(s.coords.every(Number.isFinite)).toBe(true);
      for (const m of [...s.materials, ...s.unconfirmed]) expect(known[m], `${s.site}: ${m}`).toBeDefined();
    }
    const jameson = sites.find((s) => s.system === "HIP 12099");
    expect(jameson?.materials).toContain("adaptiveencryptors");
    expect(jameson?.materials).not.toContain("embeddedfirmware");
  });

  it("names only manufactured materials in the High Grade Emissions rules", () => {
    for (const sym of Object.keys(HGE)) expect(known[sym]?.kind, sym).toBe("manufactured");
  });

  it("picks the nearest sites per material, a confirmed one ahead of an unconfirmed one nearly as near", () => {
    const sites = [
      site("far", [100, 0, 0], ["a"]),
      site("near unconfirmed", [90, 0, 0], [], ["a"]),
      site("near", [10, 0, 0], ["b"]),
      site("nearest unconfirmed", [5, 0, 0], [], ["b"]),
    ];
    const got = nearestMaterialSites(sites, ["a", "b", "c"], { x: 0, y: 0, z: 0 });
    expect(got.a!.map((s) => [s.site, s.unconfirmed])).toEqual([
      ["far", false],
      ["near unconfirmed", true],
    ]);
    expect(got.b!.map((s) => s.site)).toEqual(["nearest unconfirmed", "near"]);
    expect(got.c).toBeUndefined();
    expect(got.b![0]!.distanceLy).toBe(5);
  });

  it("shortens a site's name for the list", () => {
    expect(shortSite("Jameson Crash Site (CMDR John Jameson's crashed Cobra Mk III)")).toBe("Jameson Crash Site");
    expect(shortSite("Dav's Hope")).toBe("Dav's Hope");
  });
});
