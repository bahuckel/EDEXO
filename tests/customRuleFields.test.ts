/**
 * His own rules, widened (owner 2026-12-05: "add star types, planet types, sizes, temperatures, and other criteria that
 * we follow"; "make sure it includes sounds made by the custom rule"). src/shared/customBodyRules.ts.
 */
import { describe, expect, it } from "vitest";
import { customRuleHits, planetTypesOf, sanitizeCustomRules, starKindsOf, type CustomBodyRule } from "../src/shared/customBodyRules.js";
import { chimeForNotices } from "../src/shared/noticeSounds.js";

const rule = (conds: CustomBodyRule["conds"], extra: Partial<CustomBodyRule> = {}): CustomBodyRule => ({ id: "r1", name: "Mine", on: true, conds, ...extra });

describe("star kinds and planet types picked from a list", () => {
  it("knows a star's kinds", () => {
    expect([...starKindsOf("M_RedGiant")].sort()).toEqual(["giant", "rare"]);
    expect([...starKindsOf("A_BlueWhiteSuperGiant")].sort()).toEqual(["rare", "supergiant"]);
    expect([...starKindsOf("MS")].sort()).toEqual(["C", "rare"]);
    expect([...starKindsOf("M")]).toEqual(["M"]);
    expect([...starKindsOf("DA")]).toEqual(["D"]);
    expect([...starKindsOf("Y")]).toEqual(["brown"]);
    expect([...starKindsOf("SupermassiveBlackHole")].sort()).toEqual(["H", "rare"]);
  });

  it("knows a planet's types; every gas giant is also any gas giant", () => {
    expect([...planetTypesOf("Sudarsky class I gas giant")].sort()).toEqual(["gg", "gg1"]);
    expect([...planetTypesOf("Helium rich gas giant")].sort()).toEqual(["gg", "heliumRich"]);
    expect([...planetTypesOf("Water giant")].sort()).toEqual(["gg", "waterGiant"]);
    expect([...planetTypesOf("Earthlike body")]).toEqual(["elw"]);
    expect([...planetTypesOf("High metal content body")]).toEqual(["hmc"]);
  });

  it("a rule on them matches, and says why", () => {
    const r = rule([{ field: "starKind", op: "is", value: "rare" }]);
    expect(customRuleHits({ starType: "M_RedGiant" }, [r])).toEqual([{ key: "rule:r1", label: "Mine", why: "Star kind Any rare star (1 in 150 or rarer)" }]);
    expect(customRuleHits({ starType: "K" }, [r])).toEqual([]);
    // A planet is not of a star kind at all, "is not" included.
    expect(customRuleHits({ planetClass: "Icy body" }, [rule([{ field: "starKind", op: "isnt", value: "rare" }])])).toEqual([]);
    expect(customRuleHits({ planetClass: "Sudarsky class II gas giant" }, [rule([{ field: "planetType", op: "is", value: "gg" }])])).toHaveLength(1);
    expect(customRuleHits({ planetClass: "Icy body", rings: [{ ringClass: "eRingClass_MetalRich" } as never] }, [rule([{ field: "ringType", op: "is", value: "metalrich" }])])).toHaveLength(1);
  });
});

describe("the new figures", () => {
  it("stars: mass, age, subclass, luminosity class", () => {
    const star = { starType: "M_RedGiant", stellarMass: 1.8, ageMy: 9000, subclass: 4, luminosity: "IIIb", absoluteMagnitude: -1.2 };
    const r = rule([
      { field: "starMass", op: "ge", value: 1.5 },
      { field: "ageMy", op: "gt", value: 5000 },
      { field: "subclass", op: "le", value: 5 },
      { field: "luminosity", op: "has", value: "III" },
      { field: "absMag", op: "lt", value: 0 },
    ]);
    expect(customRuleHits(star, [r])).toHaveLength(1);
  });

  it("planets: helium, rotation, tilt, orbit, nobody discovered or mapped it", () => {
    const gg = {
      planetClass: "Sudarsky class I gas giant",
      atmosphereComposition: [{ Name: "Hydrogen", Percent: 72 }, { Name: "Helium", Percent: 28 }],
      rotationPeriod: -2 * 86_400,
      axialTilt: Math.PI / 4,
      semiMajorAxis: 600 * 299_792_458,
      wasDiscovered: false,
      wasMapped: false,
    };
    const r = rule([
      { field: "heliumPct", op: "ge", value: 27.5 },
      { field: "rotationDays", op: "lt", value: 3 },
      { field: "axialTiltDeg", op: "gt", value: 40 },
      { field: "orbitLs", op: "ge", value: 500 },
      { field: "firstDiscovered", op: "yes" },
      { field: "firstMapped", op: "yes" },
    ]);
    const [hit] = customRuleHits(gg, [r]);
    expect(hit?.why).toContain("Helium in the atmosphere 28 %");
    expect(hit?.why).toContain("Axial tilt 45 °");
  });

  it("keeps only well-formed choices and a known chime", () => {
    const out = sanitizeCustomRules([
      { id: "a", name: "x", conds: [{ field: "starKind", op: "is", value: "giant" }, { field: "starKind", op: "is", value: "bogus" }], sound: "scanner" },
      { id: "b", name: "y", conds: [], sound: "klaxon" },
    ]);
    expect(out[0]).toMatchObject({ conds: [{ field: "starKind", op: "is", value: "giant" }], sound: "scanner" });
    expect(out[1]!.sound).toBeUndefined();
  });
});

describe("a rule's own chime", () => {
  const s = { on: true, sound: "codex" as const, volume: 100, forOccasion: {} };
  it("wins over Your own rules; following it rings that; off stays silent", () => {
    expect(chimeForNotices(["rule:r1:1:2"], { ...s, forRule: { r1: "scanner" } })).toBe("scanner");
    expect(chimeForNotices(["rule:r1:1:2"], s)).toBe("codex");
    expect(chimeForNotices(["rule:r1:1:2"], { ...s, forRule: { r1: "off" } })).toBeNull();
    // Its own chime rings even with Your own rules off.
    expect(chimeForNotices(["rule:r1:1:2"], { ...s, forOccasion: { rule: "off" }, forRule: { r1: "hum" } })).toBe("hum");
    expect(chimeForNotices(["rule:r1:1:2"], { ...s, forOccasion: { rule: "off" } })).toBeNull();
  });
});
