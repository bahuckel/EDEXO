import { describe, expect, it } from "vitest";
import {
  parseCheckoutItems,
  parseConstructionDepots,
  parseDistanceBySystem,
  parseDockedStation,
  parseSystemNames,
} from "../../../../src/server/colonize/ipc/payload";

describe("small parsers", () => {
  it("parseCheckoutItems keeps rows with any name and defaults the tonnage", () => {
    expect(
      parseCheckoutItems([{ id: "steel", quantityTons: 0 }, { name: "" }, null, "x", { nameLocalised: "CMM" }]),
    ).toEqual([
      { id: "steel", name: "", nameLocalised: "", quantityTons: 1 },
      { id: "", name: "", nameLocalised: "CMM", quantityTons: 1 },
    ]);
  });

  it("parseDockedStation needs both the system and the station", () => {
    expect(parseDockedStation({ systemName: " Sol ", stationName: "Abraham Lincoln" })).toEqual({
      systemName: "Sol",
      stationName: "Abraham Lincoln",
    });
    expect(parseDockedStation({ systemName: "Sol", stationName: " " })).toBeNull();
    expect(parseDockedStation("Sol")).toBeNull();
  });

  it("parseSystemNames trims and drops blanks", () => {
    expect(parseSystemNames([" Sol ", "", 3, "Achenar"])).toEqual(["Sol", "Achenar"]);
    expect(parseSystemNames("Sol")).toEqual([]);
  });

  it("parseDistanceBySystem keeps usable numbers only", () => {
    expect(parseDistanceBySystem({ a: 1.5, b: -1, c: Number.NaN, d: "2", e: 0 })).toEqual({ a: 1.5, e: 0 });
  });

  it("parseConstructionDepots needs a market id or a system and station", () => {
    const out = parseConstructionDepots([
      { marketId: "1" },
      { systemName: "Sol", stationName: "Site" },
      { systemName: "Sol" },
    ]);
    expect(out.map((d) => d.marketId || d.stationName)).toEqual(["1", "Site"]);
    expect(out[1]!.starSystem).toBe("Sol");
  });
});
