/**
 * @vitest-environment jsdom
 *
 * Search the galaxy (src/client/galaxySearch/useGalaxySearch.ts): an answer that comes after Clear, after the other
 * question was chosen, or after a newer search does not draw itself over what is on the map by then.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGalaxySearch, type GalaxySearchState } from "../src/client/galaxySearch/useGalaxySearch";
import type { GalaxySearchApplied } from "../src/client/galaxySearchShared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let search: GalaxySearchState;
let map: GalaxySearchApplied | null;
/** The searches not answered yet, oldest first. */
let open: { url: string; answer: (matched: number) => Promise<void>; fail: () => Promise<void> }[];

function Host() {
  search = useGalaxySearch({ onApply });
  return null;
}
const onApply = (a: GalaxySearchApplied | null) => void (map = a);

beforeEach(async () => {
  map = null;
  open = [];
  vi.stubGlobal("fetch", (url: string) => {
    if (url === "/api/galaxy/species") return Promise.resolve(Response.json({ species: [] }));
    if (url === "/api/galaxy/regions") return Promise.resolve(Response.json({ available: true, regions: [] }));
    return new Promise<Response>((ok, no) =>
      open.push({
        url,
        answer: (matchedSystems) => act(async () => ok(Response.json({ hits: [], matchedSystems }))),
        fail: () => act(async () => no(new TypeError("Failed to fetch"))),
      }),
    );
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Host />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("a galaxy search answered late", () => {
  it("stays off the map after Clear, and the button is free again at once", async () => {
    act(() => void search.run());
    expect(search.busy).toBe(true);
    act(() => search.clear());
    expect(search.busy).toBe(false);
    await open[0]!.answer(7);
    expect([map, search.result]).toEqual([null, null]);
  });

  it("stays off the map once the other question is chosen, its error too", async () => {
    act(() => void search.run());
    act(() => search.switchMode("possible"));
    await open[0]!.answer(7);
    expect([map, search.result]).toEqual([null, null]);
    act(() => void search.runPossible());
    act(() => search.switchMode("recorded"));
    await open[1]!.fail();
    expect([map, search.scan, search.error]).toEqual([null, null, null]);
  });

  it("does not replace a newer one, nor end its waiting", async () => {
    act(() => void search.run());
    act(() => search.clear());
    act(() => void search.run());
    await open[0]!.answer(1);
    expect([map, search.busy]).toEqual([null, true]);
    await open[1]!.answer(2);
    expect([map?.matchedSystems, search.busy]).toEqual([2, false]);
  });
});
