/**
 * Star types rarer than 1 in 500 main stars (src/shared/rareStars.ts; owner 2026-12-05).
 */
import { describe, expect, it } from "vitest";
import { rareFamilyOfLabel, rareFamilyOfStarType } from "../src/shared/rareStars.js";

describe("a rare star's family", () => {
  it("from a journal StarType", () => {
    expect(rareFamilyOfStarType("MS")).toBe("carbon");
    expect(rareFamilyOfStarType("CN")).toBe("carbon");
    expect(rareFamilyOfStarType("WNC")).toBe("wolfRayet");
    expect(rareFamilyOfStarType("M_RedSuperGiant")).toBe("supergiant");
    expect(rareFamilyOfStarType("K_OrangeGiant")).toBe("giant");
    expect(rareFamilyOfStarType("M_RedGiant4")).toBe("giant");
    expect(rareFamilyOfStarType("O")).toBe("oStar");
    expect(rareFamilyOfStarType("AeBe")).toBe("herbig");
    expect(rareFamilyOfStarType("H")).toBe("blackHole");
    expect(rareFamilyOfStarType("SupermassiveBlackHole")).toBe("blackHole");
    expect(rareFamilyOfStarType("X")).toBe("exotic");
    // Not rare: B main sequence 1 in 65, T Tauri 1 in 86, neutron stars 1 in 22, brown dwarfs, B to M.
    // Not rare: white dwarfs and B (owner 2026-12-05), T Tauri, neutron stars, brown dwarfs, A to M.
    for (const t of ["DA", "DC", "DAV", "N", "TTS", "M", "K", "B", "A", "L", "T", "Y", ""]) expect(rareFamilyOfStarType(t)).toBeNull();
    expect(rareFamilyOfStarType("B_BlueWhiteSuperGiant")).toBe("supergiant");
  });

  it("from a label in words, Spansh's or the app's", () => {
    expect(rareFamilyOfLabel("M (Red super giant) Star")).toBe("supergiant");
    expect(rareFamilyOfLabel("M giant")).toBe("giant");
    expect(rareFamilyOfLabel("Wolf-Rayet NC")).toBe("wolfRayet");
    expect(rareFamilyOfLabel("MS-type")).toBe("carbon");
    expect(rareFamilyOfLabel("carbon star (CJ)")).toBe("carbon");
    expect(rareFamilyOfLabel("Herbig Ae/Be star")).toBe("herbig");
    expect(rareFamilyOfLabel("O9 Vz")).toBe("oStar");
    expect(rareFamilyOfLabel("Black hole")).toBe("blackHole");
    for (const l of ["White Dwarf (DAB)", "white dwarf (DC)", "neutron star", "K5 Va", "M", "B (Blue-White) Star", "T Tauri star"])
      expect(rareFamilyOfLabel(l)).toBeNull();
  });
});
