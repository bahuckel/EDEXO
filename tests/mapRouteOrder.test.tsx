// @vitest-environment jsdom
/**
 * The galaxy map reads the ship's place on every jump: an answer that comes in after a later read's must not put the
 * ship, or the camera, back where it was.
 */
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { GalaxyRouteDTO } from "@shared/types";
import { useRoutePoll } from "../src/client/galaxyMap/useMapFeeds";
import { screen, settle } from "./helpers/screen";

vi.mock("../src/client/serverChanges", () => ({ onServerChange: () => () => {} }));

const s = screen();
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

it("draws the newest route, whatever order the answers come in", async () => {
  const waiting: ((x: number) => void)[] = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((r) => waiting.push((x) => r(new Response(JSON.stringify({ route: [], position: { x, y: 0, z: 0 }, mineRev: "1" }))))));
  const drawn: (number | undefined)[] = [];
  const flown: number[] = [];
  const engine = {
    current: {
      setRoute: (_r: unknown, p: { x: number } | null) => void drawn.push(p?.x),
      flyTo: (p: { x: number }) => void flown.push(p.x),
      getStats: () => ({ distanceLy: 500 }),
    },
  };
  const ref = <T,>(current: T) => ({ current });
  const refs = { mineRev: ref<string | null>(null), loadMine: ref(null), lastShip: ref(null), followRef: ref(true), readRouteNow: ref<(() => void) | null>(null) };
  const setRoute = vi.fn<(d: unknown) => void>();
  const Map = () => {
    useRoutePoll({ graphics: { tier: "full" } as never, inFront: true, setRoute: setRoute as never, engine: engine as never, ...(refs as unknown as Record<"mineRev" | "loadMine" | "lastShip" | "followRef" | "readRouteNow", never>) });
    return null;
  };
  await s.show(<Map />);
  act(() => void (refs.readRouteNow.current?.(), refs.readRouteNow.current?.()));
  expect(waiting).toHaveLength(3);
  for (const [i, x] of [[0, 1], [2, 3], [1, 2]] as const) {
    waiting[i]!(x);
    await settle();
  }
  expect([drawn, flown]).toEqual([[1, 3], [3]]);
  expect((setRoute.mock.calls.at(-1)![0] as GalaxyRouteDTO).position!.x).toBe(3);
});
