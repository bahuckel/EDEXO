// @vitest-environment jsdom
/**
 * The galaxy map's bookmark pins follow the bookmarks: one set or taken away in any window is read at once, and the
 * chosen pin stays the chosen one when the list moves (client/galaxyMap/useMapFeeds.ts). And what the map colours by
 * the first time (client/galaxy3d/mapConstants.ts).
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyLayerDTO } from "@shared/galaxyLayers.js";
import { firstColour } from "../src/client/galaxy3d/mapConstants";
import { useBookmarksChanged } from "../src/client/galaxyMap/useMapFeeds";
import { screen, settle } from "./helpers/screen";

const changed = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    changed.listeners.set(topic, fn);
    return () => void changed.listeners.delete(topic);
  },
}));

let s: ReturnType<typeof screen>;
beforeEach(() => void (s = screen()));
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

describe("the pins", () => {
  const list = (...xs: number[]) => ({ points: xs.map((x) => [x, 0, 0]) }) as unknown as GalaxyLayerDTO;
  let waiting: ((d: GalaxyLayerDTO) => void)[];
  let drawn: GalaxyLayerDTO | undefined;
  const engine = { current: { selected: null as unknown, select: vi.fn(), setMarkers: vi.fn() } };
  const Map = ({ inFront = true }: { inFront?: boolean }) => {
    const [data, setData] = useState<Record<string, GalaxyLayerDTO>>({});
    drawn = data.bookmarks;
    useBookmarksChanged({ engine: engine as never, inFront, setExtraData: setData as never });
    return null;
  };
  beforeEach(() => {
    waiting = [];
    drawn = undefined;
    engine.current = { selected: null, select: vi.fn(), setMarkers: vi.fn() };
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => waiting.push((d) => r(new Response(JSON.stringify(d))))));
  });
  const change = () => changed.listeners.get("bookmarks")!();

  it("are read when a bookmark changes, the newest answer counting", async () => {
    await s.show(<Map />);
    change();
    change();
    waiting[1]!(list(1, 2));
    await settle();
    waiting[0]!(list(1));
    await settle();
    expect(drawn).toEqual(list(1, 2));
    // Nothing new: nothing drawn again.
    change();
    waiting[2]!(list(1, 2));
    await settle();
    expect(engine.current.setMarkers).toHaveBeenCalledTimes(1);
  });

  it("keep the chosen one chosen when its place in the list moves, and let it go when it is gone", async () => {
    const chosen = { kind: "marker", layer: "x-bookmarks", id: "1", x: 2, y: 0, z: 0 };
    engine.current.selected = chosen;
    await s.show(<Map />);
    change();
    waiting[0]!(list(9, 1, 2));
    await settle();
    expect(engine.current.select).toHaveBeenLastCalledWith({ ...chosen, id: "2" });
    engine.current.selected = { ...chosen, id: "2" };
    change();
    waiting[1]!(list(9, 1));
    await settle();
    expect(engine.current.select).toHaveBeenLastCalledWith(null);
  });

  it("are not read for a map behind another tab, and once when it is back", async () => {
    await s.show(<Map />);
    await s.show(<Map inFront={false} />);
    expect(changed.listeners.has("bookmarks")).toBe(false);
    expect(waiting).toHaveLength(0);
    await s.show(<Map />);
    expect(waiting).toHaveLength(1);
    waiting[0]!(list(7));
    await settle();
    expect(drawn).toEqual(list(7));
  });
});

describe("what the map colours by the first time", () => {
  const KEY = "edexo.filters.galaxy.view.colour";
  afterEach(() => localStorage.removeItem(KEY));
  it("is the star, unless species or value was picked before", () => {
    expect(firstColour()).toBe(3);
    for (const [before, now] of [["0", 3], ["1", 1], ["2", 2], ["nonsense", 3]] as const) {
      localStorage.setItem(KEY, before);
      expect(firstColour()).toBe(now);
    }
  });
});
