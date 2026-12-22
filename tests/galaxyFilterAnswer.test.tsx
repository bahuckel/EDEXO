/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import { useFilterAnswer } from "../src/client/galaxyMap/useMapLayers";
import { refreshFilter, setFilter } from "../src/client/galaxy3d/engineFilter";
import { EMPTY_GALAXY_FILTER } from "../src/client/GalaxyFilterPanel";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("stops saying Finding... when a filter ticked for a moment is unticked", async () => {
  vi.useFakeTimers();
  const answer = new Uint8Array(17);
  answer.set(new TextEncoder().encode("EDXFLT01"));
  vi.stubGlobal("fetch", async () => new Response(answer));
  let busy = false;
  const engine = { current: { setFilter() {} } };
  const kept = { current: null };
  function Host({ filter }: { filter: typeof EMPTY_GALAXY_FILTER }) {
    useFilterAnswer({
      filter,
      engine: engine as never,
      filterAnswer: kept,
      setFilterMatched: () => {},
      setFilterBusy: (b) => void (busy = b as boolean),
    });
    return null;
  }
  const one = { ...EMPTY_GALAXY_FILTER, genera: ["bacterium"] };
  const two = { ...one, genera: ["bacterium", "stratum"] };
  const root = createRoot(document.createElement("div"));
  const draw = (filter: typeof EMPTY_GALAXY_FILTER) => act(async () => root.render(<Host filter={filter} />));
  await draw(one);
  await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
  expect(busy).toBe(false);
  await draw(two);
  expect(busy).toBe(true);
  await draw(one);
  expect(busy).toBe(false);
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("a remembered filter answered before the overview is there gets the same brightness", () => {
  const eng = {
    filterBits: null,
    filterMatched: 0,
    pointUniforms: { uFilter: { value: 0 }, uMatchBoost: { value: 1 } },
    overviewMatch: null as Uint8Array | null,
    overview: null as THREE.Points | null,
    stats: { stride: 1 },
    tiles: new Map(),
    invalidate() {},
  };
  const e = eng as unknown as GalaxyEngine;
  setFilter(e, new Uint8Array(100), false, 8);
  eng.overviewMatch = new Uint8Array(800);
  eng.overview = new THREE.Points();
  refreshFilter(e);
  expect(eng.pointUniforms.uMatchBoost.value).toBe(10);
});
