// @vitest-environment jsdom
/** The encyclopedia's "Clear all" left Not found yet, In region, Colour and Rarity on, and hid when only those were. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EncyclopediaModal } from "../src/client/EncyclopediaModal";
import { rememberState } from "../src/client/usePersistedState";
import { loadSpeciesDatabase } from "../src/server/speciesDb";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  const rows = loadSpeciesDatabase().species.map((entry) => ({
    entry,
    photoUrl: "",
    photoNote: null,
    exomasteryFeederBodyCount: 0,
    exomasteryProfileFilePresent: false,
    exomasteryEncyclopediaAvailable: false,
    exomasteryDataInsufficient: false,
  }));
  // One species known in a colour, for the Colour box.
  const guide = { genera: [{ id: "test", species: [{ id: rows[0]!.entry.id, colours: { map: [["K", "Emerald"]] } }] }] };
  answerWith((url) => (url === "/api/species-encyclopedia" ? { species: rows } : url === "/api/field-guide" ? guide : {}));
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});
const count = () => Number(s.host.querySelector(".ency-count strong")?.textContent);
const open = () => s.show(<EncyclopediaModal footScannedEntries={[]} spawnCompare={null} currentRegion={null} onClose={() => {}} />);

it("clears every filter, the colour beside the search box with them", async () => {
  await open();
  const all = count();
  expect(all).toBeGreaterThan(100);
  expect(s.button("Clear all")).toBeUndefined();
  s.close();

  s = screen();
  rememberState("encyclopedia.colour", "Emerald");
  await open();
  expect(count()).toBe(1);
  await s.click(s.button("Clear all"));
  expect(count()).toBe(all);
  expect(s.button("Clear all")).toBeUndefined();
});

it("does not empty the list for a remembered colour no species has", async () => {
  rememberState("encyclopedia.colour", "No Such Colour");
  await open();
  expect(count()).toBeGreaterThan(100);
});
