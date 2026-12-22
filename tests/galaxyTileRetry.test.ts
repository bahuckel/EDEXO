/**
 * The 3D map's close-up tiles (galaxy3d/engineData.ts): a tile that failed waits before it is asked for again.
 */
import { afterEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { TILE_ORIGIN, TILE_SIZE_LY } from "../src/shared/galaxyGrid";
import { updateLod } from "../src/client/galaxy3d/engineData";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks for a failed tile again after five seconds, not at once and without end", async () => {
  vi.useFakeTimers();
  const asked = vi.fn(async () => {
    if (asked.mock.calls.length > 50) eng.disposed = true; // an endless loop ends here, not with the memory
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", asked);
  const at = new THREE.Vector3(TILE_ORIGIN.x + TILE_SIZE_LY / 2, TILE_ORIGIN.y + TILE_SIZE_LY / 2, -(TILE_ORIGIN.z + TILE_SIZE_LY / 2));
  const eng = {
    api: "",
    camera: { position: at.clone().add(new THREE.Vector3(0, 100, 0)) },
    controls: { target: at, getPolarAngle: () => 1 },
    cells: { cells: [{ cx: 0, cy: 0, cz: 0, systems: 10 }] },
    fineDistance: 1e6,
    pointBudget: 1e6,
    maxWanted: 10,
    tiles: new Map(),
    inflight: new Set<string>(),
    tileRetryAt: new Map<string, number>(),
    wanted: [],
    stats: {},
    sectorNamesAsked: true,
    requests: new AbortController(),
    disposed: false,
    lodDirty: false,
    publish() {},
    invalidate() {
      // The next frame's part of the engine: a pass when one is due.
      if (this.lodDirty) {
        this.lodDirty = false;
        updateLod(this as unknown as GalaxyEngine);
      }
    },
  };
  updateLod(eng as unknown as GalaxyEngine);
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked.mock.calls.length).toBe(1);
  await vi.advanceTimersByTimeAsync(4500);
  expect(asked.mock.calls.length).toBe(2);
  eng.disposed = true;
});
