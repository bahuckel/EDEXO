// @vitest-environment jsdom
/**
 * Data that was downloaded while the galaxy map was open: its layer is asked for again and drawn, whichever screen
 * started the download, and the chosen point stays that system (client/galaxyMap/useMapFeeds.ts, server/mapDataFiles.ts).
 */
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { useRef, useState } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyLayerDTO, GalaxyLayerKind, MapDataDTO } from "../src/shared/galaxyLayers";
import { useExtraLayers, useMapDataChanged } from "../src/client/galaxyMap/useMapFeeds";
import type { ExtraData } from "../src/client/galaxyMap/mapTypes";
import { resolveCarrierCachePath } from "../src/server/edastroCarriers.js";
import { mapDataFiles } from "../src/server/mapDataFiles.js";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const server = vi.hoisted(() => ({ changed: new Map<string, () => void>() }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    server.changed.set(topic, fn);
    return () => void server.changed.delete(topic);
  },
}));

interface Point {
  id: string;
  x: number;
}
/** The engine as far as layers go: what is drawn, and the chosen point. */
const engine = () => {
  const layers = new Map<string, Point[]>();
  const e = {
    layers,
    selected: null as null | { kind: string; layer: string; id: string; x: number; y: number; z: number },
    select: vi.fn((s: never) => void (e.selected = s)),
    hasMarkerLayer: (n: string) => !!layers.get(n)?.length,
    setMarkers: (n: string, items: Point[]) => void layers.set(n, items),
    setMarkerLayerVisible: () => {},
  };
  return e;
};

let s: Screen;
let e: ReturnType<typeof engine>;
let files: MapDataDTO;
let lists: Partial<Record<GalaxyLayerKind, GalaxyLayerDTO>>;
let asked: { url: string }[];
const list = (kind: GalaxyLayerKind, ...xs: number[]): GalaxyLayerDTO => ({ kind, available: xs.length > 0, points: xs.map((x) => [x, 0, 0, `Sys ${x}`, 0, ""]), details: [""] });
const reads = (kind: GalaxyLayerKind) => asked.filter((a) => a.url === `/api/galaxy/layers?kind=${kind}`).length;
const xs = (kind: GalaxyLayerKind) => e.layers.get(`x-${kind}`)?.map((p) => p.x);

function Map_({ on, inFront = true }: { on: GalaxyLayerKind[]; inFront?: boolean }) {
  const [extraData, setExtraData] = useState<ExtraData>({});
  const layerAsked = useRef(new Set<GalaxyLayerKind>());
  const ref = { current: e } as never;
  useMapDataChanged({ inFront, setExtraData });
  useExtraLayers({
    extraOn: Object.fromEntries(on.map((k) => [k, true])) as Record<GalaxyLayerKind, boolean>,
    extraData, setExtraData, layerAsked, track: ((_l: string, p: Promise<unknown>) => p) as never, engine: ref, stats: null,
  }); // prettier-ignore
  return null;
}
beforeEach(() => {
  e = engine();
  files = { stations: null, carriers: null, poi: null, nsp: null };
  lists = {};
  asked = answerWith((url) =>
    url === "/api/galaxy/map-data" ? files : (lists[new URL(url, "http://x").searchParams.get("kind") as GalaxyLayerKind] ?? list("poi")),
  );
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});
const downloaded = async (kind: keyof MapDataDTO, ...points: number[]) => {
  lists[kind] = list(kind, ...points);
  files = { ...files, [kind]: (files[kind] ?? 0) + 1 };
  act(() => server.changed.get("map-data")?.());
  await settle();
};

describe("a layer whose data is downloaded while the map is open", () => {
  it("is drawn when the first download finishes, and again after the next one", async () => {
    await s.show(<Map_ on={["carriers"]} />);
    expect(xs("carriers")).toEqual([]);
    await downloaded("carriers", 1, 2);
    expect(xs("carriers")).toEqual([1, 2]);
    await downloaded("carriers", 3);
    expect(xs("carriers")).toEqual([3]);
  });

  it("is the only one asked for again, and only for new data", async () => {
    lists.poi = list("poi", 5);
    await s.show(<Map_ on={["carriers", "poi"]} />);
    await downloaded("carriers", 1);
    act(() => server.changed.get("map-data")?.());
    await settle();
    expect([reads("carriers"), reads("poi")]).toEqual([2, 1]);
  });

  it("is asked for again when the map comes back to the front", async () => {
    await s.show(<Map_ on={["nsp"]} />);
    await s.show(<Map_ on={["nsp"]} inFront={false} />);
    await downloaded("nsp", 4);
    expect(xs("nsp")).toEqual([]);
    await s.show(<Map_ on={["nsp"]} />);
    expect(xs("nsp")).toEqual([4]);
  });

  it("is asked for again when it is switched on again with nothing to show", async () => {
    await s.show(<Map_ on={["poi"]} />);
    lists.poi = list("poi", 6);
    await s.show(<Map_ on={[]} />);
    await s.show(<Map_ on={["poi"]} />);
    expect(xs("poi")).toEqual([6]);
  });
});

describe("the chosen station system when the stations are new", () => {
  const choose = async (x: number, ...after: number[]) => {
    lists.stations = list("stations", 10, 20);
    await s.show(<Map_ on={["stations"]} />);
    e.selected = { kind: "marker", layer: "x-stations", id: "1", x, y: 0, z: 0 };
    await downloaded("stations", ...after);
    return e.selected;
  };
  it("is found again at its new place in the list", async () => {
    expect(await choose(20, 5, 10, 20)).toMatchObject({ id: "2", x: 20 });
  });
  it("is let go when it is no longer there", async () => {
    expect(await choose(20, 10, 30)).toBeNull();
  });
});

describe("what the server says about the downloads", () => {
  const saved = process.env.EDEXO_USER_DATA_DIR;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "edexo-mapdata-"));
    process.env.EDEXO_USER_DATA_DIR = dir;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.EDEXO_USER_DATA_DIR;
    else process.env.EDEXO_USER_DATA_DIR = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  it("changes when a file comes, and when a newer one takes its place", () => {
    const before = mapDataFiles();
    expect(before.carriers).toBeNull();
    writeFileSync(resolveCarrierCachePath(), "callsign\n");
    const first = mapDataFiles();
    expect(first).toEqual({ ...before, carriers: expect.any(Number) });
    utimesSync(resolveCarrierCachePath(), new Date(), new Date(Date.now() + 60_000));
    expect(mapDataFiles().carriers).not.toBe(first.carriers);
  });
});
