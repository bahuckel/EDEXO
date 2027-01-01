/**
 * @vitest-environment jsdom
 *
 * The sector map with a search on it: the sector under the pointer, its systems and a system's bodies count what the
 * markers count, for a whole genus too, and for a plant the map has never recorded.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GalaxySectorMap } from "../src/client/GalaxySectorMap";
import type { GalaxySearchApplied } from "../src/client/galaxySearchShared";
import type { SectorMapFile, SectorSystem } from "../src/shared/sectorMapFile";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const file: SectorMapFile = {
  generatedAt: "", note: "", sectorNameSource: "",
  cells: [
    {
      key: "1:2:3", x: 1, y: 2, z: 3, name: "Testo",
      taxa: { "tussock one": [4, 0, 0, 0], "tussock two": [2, 0, 0, 0], "bacterium one": [90, 0, 0, 0], "roseum brain tree": [3, 0, 0, 0] },
    },
  ],
  taxonGenus: { "tussock one": "tussock", "tussock two": "tussock", "bacterium one": "bacterium", "roseum brain tree": "brain trees" },
};
const body = (name: string, species: string[]) => ({ name, species, genuses: [], signal: 0 });
const systems: SectorSystem[] = [
  { key: "1", name: "Testo One", x: 10, y: 0, z: 10, taxa: { "tussock one": [1, 0, 0, 0], "bacterium one": [1, 0, 0, 0] }, bodies: [body("A 1", ["tussock one"]), body("A 2", ["bacterium one"])] },
  { key: "2", name: "Testo Two", x: 90, y: 0, z: 90, taxa: { "bacterium one": [1, 0, 0, 0] }, bodies: [body("B 1", ["bacterium one"])] },
];

let s: Screen;
beforeEach(() => {
  answerWith(() => ({ systems }));
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

const searched = (species: string | null, genus: string): GalaxySearchApplied => ({ genus, species, label: "the plant", hits: [], spreadCells: 0, matchedSystems: 0 });
async function show(search: GalaxySearchApplied | null) {
  await s.show(<GalaxySectorMap file={file} search={search} />);
  const find = s.host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(find, "testo");
    find.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const readout = () => [...s.host.querySelectorAll(".galaxy-map__readout li span:first-child")].map((e) => e.textContent);

describe("the sector map with a search on it", () => {
  it("counts a whole genus in the sector's readout, not everything there", async () => {
    await show(searched(null, "tussock"));
    expect(readout()).toEqual(["tussock one", "tussock two"]);
  });

  it("lists only the systems and bodies with the genus", async () => {
    await show(searched(null, "tussock"));
    const marker = s.host.querySelector(".galaxy-map__sector, circle")!;
    await act(async () => void marker.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await settle();
    const panel = s.host.querySelector(".sector-systems")!;
    expect(panel.textContent).toContain("1 system ·");
    await act(async () => void panel.querySelector("svg circle")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect([...panel.querySelectorAll(".sector-systems__bodies strong")].map((e) => e.textContent)).toEqual(["A 1"]);
  });

  it("finds a species the map writes the other way round", async () => {
    await show(searched("brain tree roseum", "brain trees"));
    expect(s.text()).not.toContain("no sector in this map has recorded it");
    expect(readout()).toEqual(["roseum brain tree"]);
  });

  it("says nothing is recorded in a sector for a plant the map never recorded", async () => {
    await show(searched("crystalline shards", "crystalline shards"));
    expect(s.text()).toContain("no sector in this map has recorded it");
    expect(readout()).toEqual([]);
    expect(s.text()).toContain("Nothing recorded here for that selection.");
  });

  it("shows everything without a search", async () => {
    await show(null);
    expect(readout()).toHaveLength(4);
  });
});

describe("a region's sectors, listed below the map", () => {
  const two: SectorMapFile = { ...file, cells: [...file.cells, { key: "2:2:3", x: 2, y: 2, z: 3, name: "Otra", taxa: { "bacterium one": [7, 0, 0, 0] } }] };
  /** The whole map one region, or none of it named. */
  const everywhere = (region: number) => ({ regions: ["", "Testo Reach"], regionmap: Array.from({ length: 2048 }, () => [[2048, region]] as [number, number][]) });
  const list = () => [...s.host.querySelectorAll(".galaxy-region__row")].map((e) => e.textContent);
  const draw = async (region: number, search: GalaxySearchApplied | null) => {
    await s.show(<GalaxySectorMap file={two} search={search} regionMap={everywhere(region)} />);
    await settle();
  };
  const open = async (sectors: string) => {
    const circle = [...s.host.querySelectorAll("circle")].find((c) => c.textContent?.includes(sectors) && c.textContent.includes("Click to list its sectors"))!;
    await act(async () => void circle.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  };

  it("follow another search while the list is open", async () => {
    await draw(1, null);
    await open("2 sectors");
    expect(list()).toHaveLength(2);
    await draw(1, searched(null, "tussock"));
    expect(list()).toHaveLength(1);
    expect(list()[0]).toContain("Testo");
    expect(s.host.querySelector(".galaxy-region__head")!.textContent).toContain("1 sector · 6 bodies recorded");
    await draw(1, null);
    expect(list()).toHaveLength(2);
    await s.click(s.button("Close"));
    expect(list()).toEqual([]);
  });

  it("outside the named regions stay that one sector's", async () => {
    await draw(0, null);
    await open("7 bodies recorded");
    expect(list()).toHaveLength(1);
    expect(list()[0]).toContain("Otra");
  });
});
