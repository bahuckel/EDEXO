/**
 * @vitest-environment jsdom
 *
 * A gas giant's cloud colours (shared/giantColours.ts): from the scanner to the System map, and the block that shows
 * them in the body's details (client/GiantColours.tsx).
 */
import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { GiantColours } from "../src/client/GiantColours";
import { colourHex, hasOwnColours, isDefaultGreen } from "../src/shared/giantColours";
import type { SystemMapBodyDetailDTO } from "../src/shared/types";
import { GameStateStore } from "../src/server/gameState.js";
import { setNotableOptionsProvider } from "../src/server/notableOptions.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { buildSystemMapSnapshot } from "../src/server/systemMap.js";
import type { JournalLine } from "../src/shared/types.js";

type Colours = [number, number, number][];
/** A real one, green in its fifth layer. */
const SEVEN: Colours = [[132.4, 124, 111], [86, 68, 54], [34, 19, 11], [40, 33, 23], [-1.2, 191, 0.4], [97, 98, 99], [107, 108, 256.1]];

describe("the colours", () => {
  it("as the page writes them, one past either end held to it", () => {
    expect([SEVEN[0]!, SEVEN[4]!, SEVEN[6]!].map(colourHex)).toEqual(["#847c6f", "#00bf00", "#6b6cff"]);
  });
  it("only the game's own green counts as green", () => {
    expect(SEVEN.map(isDefaultGreen)).toEqual([false, false, false, false, true, false, false]);
  });
  it("a class I from 140 K up has none of its own", () => {
    const I = "Sudarsky class I gas giant";
    expect([hasOwnColours(I, 139.84), hasOwnColours(I, 140.1), hasOwnColours(I, undefined), hasOwnColours("Water giant", 150)]).toEqual([true, false, true, true]);
  });
});

describe("the block in the body's details", () => {
  const show = (d: Partial<SystemMapBodyDetailDTO>) => {
    const box = document.createElement("div");
    box.innerHTML = renderToStaticMarkup(<GiantColours detail={{ planetClass: "Sudarsky class II gas giant", surfaceTemperature: 217.8, ...d } as SystemMapBodyDetailDTO} />);
    return box;
  };
  it("seven colours, lowest layer first, numbered as the ladder's, the green one marked", () => {
    const box = show({ giantColours: SEVEN });
    expect([...box.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    const names = [...box.querySelectorAll(".giant-colours__swatch")].map((s) => s.getAttribute("aria-label"));
    expect([names[0], names[1], names[4], names[6]]).toEqual([
      "Layer 1, the lowest: #847c6f",
      "Layer 2: #564436",
      "Layer 5: #00bf00, the game's green",
      "Layer 7, the highest: #6b6cff",
    ]);
    expect(box.querySelectorAll(".giant-colours__layer--green")).toHaveLength(1);
  });
  it("says how to get them where they are missing, and why there are none for the warmest class I", () => {
    expect(show({ giantColours: null }).textContent).toContain("Not read yet");
    expect(show({ giantColours: null, planetClass: "Sudarsky class I gas giant", surfaceTemperature: 142.8 }).textContent).toContain("None of its own");
  });
  it("is not there without the scanner, nor on any other body", () => {
    expect(show({}).innerHTML).toBe("");
  });
});

describe("on the System map", () => {
  afterEach(() => setNotableOptionsProvider(() => ({ green: { marks: { get: () => null } }, features: new Set(), rules: [] })));

  const j = (o: Record<string, unknown>) => ({ timestamp: "2026-12-20T10:00:00Z", ...o }) as unknown as JournalLine;
  function details(coloursOf: (key: string) => Colours | null | undefined) {
    const st = new GameStateStore();
    st.apply(j({ event: "FSDJump", StarSystem: "Test", SystemAddress: 55, StarPos: [0, 0, 0] }));
    const scan = (BodyID: number, PlanetClass: string) =>
      j({ event: "Scan", ScanType: "Detailed", BodyName: `Test ${BodyID}`, BodyID, StarSystem: "Test", SystemAddress: 55, PlanetClass, MassEM: 600, Radius: 7e7, SurfaceTemperature: 260 });
    for (const [id, cls] of [[1, "Sudarsky class II gas giant"], [2, "Water giant"], [3, "Water world"]] as const) st.apply(scan(id, cls));
    setNotableOptionsProvider(() => ({ green: { marks: { get: () => null }, pictures: { greenOf: () => null, coloursOf } }, features: new Set(), rules: [] }));
    const map = buildSystemMapSnapshot(st, 55, getCachedSpeciesDatabase(), { fuelPrefixes: ["K"], neutronExact: ["N"], blackHoleExact: ["H"], whiteDwarfPrefix: "D" }, getCachedPrices(), null);
    return map!.detailsByBodyId;
  }

  it("each gas giant with its own, one not read yet known as such, other bodies without", () => {
    const by = details((key) => (key === "55:1" ? SEVEN : null));
    expect(by["1"]!.giantColours).toEqual(SEVEN);
    expect(by["2"]!.giantColours).toBeNull();
    expect("giantColours" in by["3"]!).toBe(false);
  });
  it("nothing where the scanner has read none", () => {
    expect("giantColours" in details(() => undefined)["1"]!).toBe(false);
  });
});
