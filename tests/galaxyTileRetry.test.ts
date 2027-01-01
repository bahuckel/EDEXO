/**
 * The 3D map's close-up tiles (galaxy3d/engineData.ts): a tile that failed waits before it is asked for again, and only
 * those the camera looks at are asked for, all round it on View > Performance: Ultra.
 */
import { afterEach, expect, it, vi } from "vitest";
import * as THREE from "three";
import { TILE_ORIGIN, TILE_SIZE_LY } from "../src/shared/galaxyGrid";
import { updateLod } from "../src/client/galaxy3d/engineData";
import { MAP_LEVELS, reachUniforms } from "../src/client/galaxy3d/engineReach";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Cell = { cx: number; cy: number; cz: number; systems: number };
const middle = (c: Omit<Cell, "systems">) =>
  new THREE.Vector3(
    TILE_ORIGIN.x + (c.cx + 0.5) * TILE_SIZE_LY,
    TILE_ORIGIN.y + (c.cy + 0.5) * TILE_SIZE_LY,
    -(TILE_ORIGIN.z + (c.cz + 0.5) * TILE_SIZE_LY),
  );

/** The engine as far as the choice of tiles goes: the camera in `offset` from the middle of `at`, looking at it. */
function engine(cells: Cell[], at: Cell, offset: THREE.Vector3, level: number) {
  const target = middle(at);
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 5, 1_000_000);
  camera.position.copy(target).add(offset);
  camera.lookAt(target);
  return {
    api: "",
    camera,
    controls: { target, getPolarAngle: () => 1 },
    cells: { cells },
    level: MAP_LEVELS[level]!,
    reach: reachUniforms(),
    sight: new THREE.Frustum(),
    pointer: { x: 0, y: 0 },
    tmpMat: new THREE.Matrix4(),
    fineDistance: 1e6,
    pointBudget: 1e6,
    maxWanted: 100,
    tiles: new Map(),
    inflight: new Set<string>(),
    tileRetryAt: new Map<string, number>(),
    wanted: [] as unknown[],
    stats: {} as { tilesWanted?: number },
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
}

it("asks for a failed tile again after five seconds, not at once and without end", async () => {
  vi.useFakeTimers();
  const asked = vi.fn(async () => {
    if (asked.mock.calls.length > 50) eng.disposed = true; // an endless loop ends here, not with the memory
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", asked);
  const cell = { cx: 0, cy: 0, cz: 0, systems: 10 };
  const eng = engine([cell], cell, new THREE.Vector3(0, 100, 0.01), 2);
  updateLod(eng as unknown as GalaxyEngine);
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked.mock.calls.length).toBe(1);
  await vi.advanceTimersByTimeAsync(4500);
  expect(asked.mock.calls.length).toBe(2);
  eng.disposed = true;
});

it("takes only the cells the camera looks at, and those all round it on Ultra", () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  // A row of cells along the line of sight: the camera in the middle one, just above the plane, looks at the next.
  const cells = [0, 1, 2, 3, 4].map((cx) => ({ cx, cy: 0, cz: 0, systems: 10 }));
  const wanted = (level: number) => {
    const eng = engine(cells, cells[2]!, new THREE.Vector3(-1_000, 50, 0), level);
    updateLod(eng as unknown as GalaxyEngine);
    return eng.stats.tilesWanted;
  };
  const [low, high, ultra] = [wanted(0), wanted(2), wanted(3)];
  expect(high).toBeLessThan(ultra!);
  expect(low).toBeLessThanOrEqual(high!);
  expect(low).toBeGreaterThan(0);
});
