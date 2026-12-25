// @vitest-environment jsdom
/** The Exobiology list shows a composition scan with its source, finds it by that, and stands a body with no scan. */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MyExobiologyModal } from "../src/client/MyExobiologyModal";
import type { OwnFindEntry } from "../src/shared/types";
import { answerWith, screen, type Screen } from "./helpers/screen";

const row = (over: Partial<OwnFindEntry>): OwnFindEntry => ({
  id: "a", recordedAt: "2026-12-24T05:03:28Z", confirmationSource: "composition", planetClass: "", atmosphereNorm: "", surfacePressure: null,
  surfaceTemperatureK: null, tempBandMinK: null, tempBandMaxK: null, tempMidK: null, starSystem: "Test System", systemAddress: 1, bodyId: 1,
  bodyName: "Test System 1", genusLocalised: "Osseus", genusSymbol: "", speciesLocalised: "Osseus Cornibus", speciesSymbol: "",
  variantLocalised: "Osseus Cornibus - Turquoise", speciesEntryId: null, dbProbableSpeciesId: null, dbProbableDisagreed: false, ...over,
});

let s: Screen;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  answerWith(() => ({}));
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

it("as a list and as cards, and the search takes “comp scan”", async () => {
  const entries = [
    row({}),
    row({ id: "b", bodyName: "Test System 2", variantLocalised: "Tussock Divisa - Yellow", confirmationSource: "analyse", planetClass: "Rocky body", tempBandMinK: 150, tempBandMaxK: 170, tempMidK: 160 }),
  ];
  await s.show(<MyExobiologyModal entries={entries} onClose={() => {}} />);
  const rows = () => [...s.host.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
  expect(rows()).toHaveLength(2);
  expect(rows().find((r) => r.includes("Osseus"))).toContain("Comp scan");
  expect(rows().find((r) => r.includes("Tussock"))).toMatch(/Analysed.*150 · 170/);

  const search = s.host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "comp scan");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(rows()).toHaveLength(1);
  await s.click(s.button("Cards"));
  expect(s.host.textContent).toContain("Comp scan");
});
