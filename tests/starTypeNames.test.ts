// @vitest-environment jsdom
/**
 * Giants and supergiants in the game's words, everywhere a journal StarType or StarClass is shown (owner 2026-12-05:
 * "they are shown like K_OrangeGiant0 or M_RedGiant4"; VY Canis Majoris is a red supergiant, Eorl Auwsy AI-H d11-235 a red
 * giant: M_RedGiant 4 IIIb on its Scan, StarClass "M" on its jump). src/shared/starTypeNames.ts and the places that
 * use it.
 */
import { describe, expect, it } from "vitest";
import {
  isGiantStarType,
  isSupergiantStarType,
  starClassCell,
  starTypeLabel,
  starTypePhrase,
  starTypeShort,
} from "../src/shared/starTypeNames.js";
import { starKind } from "../src/client/hud/sections/jump.js";
import { feedText } from "../src/server/eddn/watchFeed.js";

describe("a giant's name", () => {
  it("is the game's own words, with its subclass when known", () => {
    expect(starTypeLabel("M_RedGiant")).toBe("M red giant");
    expect(starTypeLabel("M_RedGiant4")).toBe("M4 red giant");
    expect(starTypeLabel("K_OrangeGiant", 0)).toBe("K0 yellow-orange giant");
    expect(starTypeLabel("M_RedSuperGiant", 1)).toBe("M1 red supergiant");
    expect(starTypeLabel("A_BlueWhiteSuperGiant")).toBe("A blue-white supergiant");
    expect(starTypeLabel("B_BlueWhiteSuperGiant")).toBe("B blue-white supergiant");
    expect(starTypeLabel("F_WhiteSuperGiant")).toBe("F white supergiant");
    expect(starTypeLabel("G_WhiteSuperGiant")).toBe("G white-yellow supergiant");
    // A code the table does not know still reads as words.
    expect(starTypeLabel("O_BlueWhiteSuperGiant")).toBe("O blue-white supergiant");
  });

  it("leaves every other type as before", () => {
    expect(starTypeLabel("M")).toBe("M-type star");
    expect(starTypeLabel("M", 3)).toBe("M-type star");
    expect(starTypeLabel("DA")).toBe("white dwarf (DA)");
    expect(starTypeLabel("N")).toBe("neutron star");
    expect(starTypeLabel("SupermassiveBlackHole")).toBe("supermassive black hole");
  });

  it("short, in a sentence and in a table cell", () => {
    expect(starTypeShort("M_RedGiant")).toBe("M giant");
    expect(starTypeShort("A_BlueWhiteSuperGiant")).toBe("A supergiant");
    expect(starTypeShort("M")).toBe("M");
    expect(starTypeShort("DA")).toBe("DA");
    // Sagittarius A* (owner 2026-12-19: the HUD's route strip dropped it, its class too wide for the row).
    expect(starTypeShort("SupermassiveBlackHole")).toBe("SMBH");
    expect(starTypePhrase("K_OrangeGiant")).toBe("K yellow-orange giant");
    expect(starTypePhrase("K")).toBe("K star");
    expect(starClassCell("M_RedGiant", 4)).toBe("M4 red giant");
    expect(starClassCell("K_OrangeGiant", 0)).toBe("K0 yellow-orange giant");
    expect(starClassCell("M", 4)).toBe("M4");
    expect(starClassCell("DA", null)).toBe("DA");
    expect(starClassCell("SupermassiveBlackHole", 0)).toBe("supermassive black hole");
  });

  it("tells giants and supergiants from the rest", () => {
    expect(isGiantStarType("M_RedGiant")).toBe(true);
    expect(isGiantStarType("M_RedSuperGiant")).toBe(true);
    expect(isGiantStarType("M")).toBe(false);
    expect(isGiantStarType("SupermassiveBlackHole")).toBe(false);
    expect(isSupergiantStarType("M_RedSuperGiant")).toBe(true);
    expect(isSupergiantStarType("M_RedGiant")).toBe(false);
  });
});

describe("the HUD's next jump", () => {
  it("scoops at a giant and names it", () => {
    expect(starKind("M_RedSuperGiant")).toEqual({ kind: "scoop", label: "M red supergiant", note: "Scoopable" });
    expect(starKind("K_OrangeGiant")).toEqual({ kind: "scoop", label: "K yellow-orange giant", note: "Scoopable" });
    expect(starKind("M")).toEqual({ kind: "scoop", label: "M class", note: "Scoopable" });
    expect(starKind("DA").kind).toBe("noscoop");
  });
});

describe("the EDDN watch feed", () => {
  it("does not call a red giant a red dwarf", () => {
    const text = feedText({ kind: "scan", scan: { starType: "M_RedGiant", subclass: 4, luminosity: "III" } } as never);
    expect(text).toContain("M4 red giant (III)");
    expect(text).not.toMatch(/dwarf/i);
  });
});

describe("the spectral notation on the System card and map", () => {
  it("keeps the game's luminosity suffix", async () => {
    const { formatFullSpectralNotation } = await import("../src/shared/spectralNotation.js");
    expect(formatFullSpectralNotation("M_RedSuperGiant", 1, "Ia0")).toBe("M1 Ia0");
    expect(formatFullSpectralNotation("B", 3, "IIIab")).toBe("B3 IIIab");
    expect(formatFullSpectralNotation("K", 5, "Va")).toBe("K5 Va");
    expect(formatFullSpectralNotation("M", 4, null)).toBe("M4");
  });
});
