/**
 * The 3D map's "Colour by: Star": the byte a system carries (shared/starLook.ts), the file of them
 * (server/galaxyStarClasses.ts), and what the map does with it (client/galaxy3d/engineStars.ts).
 */
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import * as THREE from "three";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { STAR_CLASSES, STAR_NONE } from "../src/shared/galaxyTraits.js";
import { STAR_GIANT, STAR_LOOKS, UNKNOWN_STAR, starByte, starCode, starCss } from "../src/shared/starLook.js";
import { TILE_ORIGIN, TILE_SIZE_LY } from "../src/shared/galaxyGrid.js";
import { readStarClasses } from "../src/client/galaxy3d/galaxyBinary.js";
import { setColourMode, setStars, starUniforms, starView } from "../src/client/galaxy3d/engineStars.js";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine.js";
import { listenLocal } from "./helpers/listenLocal.js";

// A folder of its own whatever the run set: the stand-in index below would be read by every later run there.
process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(tmpdir(), "edexo-stars-"));
const held = vi.hoisted(() => ({ index: true, traits: null as unknown, reads: 0 }));
vi.mock("../src/server/bioIndex.js", async (original) => ({
  ...(await original<typeof import("../src/server/bioIndex.js")>()),
  loadBioIndexAsync: async () => {
    held.reads++;
    return held.index ? {} : null;
  },
}));
vi.mock("../src/server/galaxyTraits.js", async (original) => ({
  ...(await original<typeof import("../src/server/galaxyTraits.js")>()),
  loadSystemTraitsAsync: async () => held.traits,
}));
const { registerGalaxyDataRoutes } = await import("../src/server/routes/galaxyDataRoutes.js");
const { mapCacheKey } = await import("../src/server/galaxyMapCache.js");
const { resolveUserSettingsJsonPath } = await import("../src/server/paths.js");

const cls = (key: string) => STAR_CLASSES.findIndex((c) => c.key === key);
const TRAITS = {
  count: 4,
  main: new Uint8Array([cls("G"), STAR_NONE, cls("M"), cls("N")]),
  stars: new Uint32Array([1 << cls("G"), 0, (1 << cls("M")) | (1 << cls("SG")), 1 << cls("N")]),
};
const BYTES = [starCode("G"), 0, starCode("M") + STAR_GIANT, starCode("N")];
/** The file as it goes over the wire: its mark, how many, a byte each. */
const FILE = new Uint8Array([...Buffer.from("EDXSTR01"), 4, 0, 0, 0, ...BYTES]);

describe("a system's star byte", () => {
  it("is its class counted from one, 0 when nobody recorded it, and a giant's bit on top", () => {
    expect(starByte(cls("O"), 0)).toBe(1);
    expect(starByte(STAR_NONE, 0)).toBe(0);
    expect(starByte(STAR_CLASSES.length, 0)).toBe(0);
    expect(starByte(cls("M"), 1 << cls("SG"))).toBe(starCode("M") + STAR_GIANT);
    expect(starByte(STAR_NONE, 1 << cls("SG"))).toBe(STAR_GIANT);
  });

  it("has a look of its own for every class, and room under the giant's bit for all of them", () => {
    expect(STAR_LOOKS).toHaveLength(STAR_CLASSES.length + 1);
    expect(STAR_LOOKS.length).toBeLessThanOrEqual(STAR_GIANT);
    expect(STAR_LOOKS.indexOf(UNKNOWN_STAR)).toBe(0);
    expect(STAR_LOOKS.lastIndexOf(UNKNOWN_STAR)).toBe(0);
    expect(starCss("K")).toBe("rgb(255, 153, 56)");
  });
});

describe("the file of them", () => {
  it("is read by its mark and its count", () => {
    expect([...readStarClasses(FILE.buffer)]).toEqual(BYTES);
    expect(() => readStarClasses(new ArrayBuffer(16))).toThrow();
  });

  describe("its route", () => {
    let server: Server;
    let base: string;
    beforeAll(async () => {
      const app = express();
      registerGalaxyDataRoutes(app);
      ({ server, base } = await listenLocal(app));
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    const ask = () => fetch(`${base}/api/galaxy/star-classes`);
    const bytes = async () => [...readStarClasses(await (await ask()).arrayBuffer())];
    /** A stand-in for one of the index's files, `at` its time. */
    const file = (name: string, at: number) => {
      const dir = path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, name), name);
      utimesSync(path.join(dir, name), at, at);
    };

    it("answers 404 without an index or star data, else the bytes", async () => {
      file("bio-index.bin", 1_700_000_000);
      file("system-traits.bin.gz", 1_700_000_000);
      expect((await ask()).status).toBe(404);
      held.traits = TRAITS;
      held.index = false;
      expect((await ask()).status).toBe(404);
      held.index = true;
      expect(await bytes()).toEqual(BYTES);
    });

    it("builds it once for the same files, and again when the star data is newer", async () => {
      const key = mapCacheKey("stars");
      expect(key).not.toBe(mapCacheKey());
      await vi.waitFor(async () => {
        held.reads = 0;
        expect(await bytes()).toEqual(BYTES);
        expect(held.reads).toBe(0);
      });
      held.traits = { ...TRAITS, main: new Uint8Array([cls("K"), STAR_NONE, cls("M"), cls("N")]) };
      expect(await bytes()).toEqual(BYTES);
      file("system-traits.bin.gz", 1_700_000_100);
      expect(mapCacheKey("stars")).not.toBe(key);
      expect(await bytes()).toEqual([starCode("K"), ...BYTES.slice(1)]);
    });
  });
});

/** As much of the engine as the stars use: an overview of four systems and one tile of two. */
function engine(distance = 300) {
  const overview = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Int16Array(12), 3));
  const tile = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Int16Array(6), 3));
  const mid = TILE_SIZE_LY / 2;
  return {
    api: "",
    requests: new AbortController(),
    disposed: false,
    stats: { stars: "off", stride: 1 },
    order: { from: new Uint32Array([0, 1, 2, 3]) },
    colourMode: 0,
    starClasses: null as Uint8Array | null,
    cellSystems: null,
    cells: { cells: [{ cx: 0, cy: 0, cz: 0, systems: 400_000 }] },
    overview: { geometry: overview },
    tiles: new Map([["a", { points: { geometry: tile }, count: 2, ordinals: new Uint32Array([3, 2]) }]]),
    pointUniforms: { ...starUniforms(), uMode: { value: 0 }, uIntensity: { value: 0.5 }, uViewH: { value: 900 }, uMinSize: { value: 1.5 } },
    composite: { material: { uniforms: { uLong: { value: 0 } } } },
    markerStars: { value: 0.5 },
    controls: { target: new THREE.Vector3(TILE_ORIGIN.x + mid, TILE_ORIGIN.y + mid, -(TILE_ORIGIN.z + mid)) },
    camera: { position: new THREE.Vector3(TILE_ORIGIN.x + mid, TILE_ORIGIN.y + mid + distance, -(TILE_ORIGIN.z + mid)) },
    renderer: { getPixelRatio: () => 1 },
    distance,
    invalidate: vi.fn(),
    publish: vi.fn(),
  };
}
type Fake = ReturnType<typeof engine>;
const real = (e: Fake) => e as unknown as GalaxyEngine;
const star = (g: THREE.BufferGeometry) => [...((g.getAttribute("aStar") as THREE.BufferAttribute | undefined)?.array ?? [])];
const tileOf = (e: Fake) => e.tiles.get("a")!.points.geometry;

describe("colouring the map by star", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const settle = () => vi.waitFor(() => expect(asked).toHaveBeenCalled()).then(() => new Promise((r) => setTimeout(r, 0)));
  let asked = vi.fn();
  const answer = (...answers: (() => Response)[]) => {
    asked = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]!)());
    vi.stubGlobal("fetch", asked);
  };

  it("asks for the stars once, and writes them on the overview and the tiles by each point's own system", async () => {
    answer(() => new Response(FILE));
    const e = engine();
    setColourMode(real(e), 1);
    expect(asked).not.toHaveBeenCalled();
    setColourMode(real(e), 3);
    await settle();
    expect(e.stats.stars).toBe("ready");
    expect(e.pointUniforms.uMode.value).toBe(3);
    expect(star(e.overview.geometry)).toEqual(BYTES);
    expect(star(tileOf(e))).toEqual([BYTES[3], BYTES[2]]);
    setColourMode(real(e), 0);
    setColourMode(real(e), 3);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("takes every stride-th system's star where the overview is thinned", () => {
    const e = engine();
    e.starClasses = new Uint8Array(BYTES);
    const g = new THREE.BufferGeometry();
    setStars(real(e), g, 2, (i) => i * 2);
    expect(star(g)).toEqual([BYTES[0], BYTES[2]]);
  });

  it("colours by evidence where there is no star data, and does not ask again", async () => {
    answer(() => new Response(null, { status: 404 }));
    const e = engine();
    setColourMode(real(e), 3);
    await settle();
    expect(e.stats.stars).toBe("missing");
    expect(e.pointUniforms.uMode.value).toBe(0);
    setColourMode(real(e), 2);
    setColourMode(real(e), 3);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(e.pointUniforms.uMode.value).toBe(0);
  });

  it("asks a busy server again after a while", async () => {
    vi.useFakeTimers();
    answer(() => new Response(null, { status: 503 }), () => new Response(FILE));
    const e = engine();
    setColourMode(real(e), 3);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(asked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(e.stats.stars).toBe("ready");
  });
});

describe("how big and bright the stars are", () => {
  const at = (distance: number, mode = 3, systems = 400_000) => {
    const e = engine(distance);
    e.cells.cells[0]!.systems = systems;
    e.pointUniforms.uMode.value = mode;
    starView(real(e), distance);
    return { px: e.pointUniforms.uStarPx.value, fade: e.pointUniforms.uDepth.value, long: e.composite.material.uniforms.uLong.value, light: e.pointUniforms.uIntensity.value, marks: e.markerStars.value };
  };

  it("grow as the camera comes in, are smaller in a crowd, and never under a dot or over the largest", () => {
    expect(at(300).px).toBeGreaterThan(at(600).px);
    expect(at(300).px).toBeLessThan(at(300, 3, 40_000).px);
    expect(at(20_000).px).toBe(1.5);
    expect(at(20, 3, 10).px).toBe(34);
  });

  it("are dots too where the camera's target is in empty space: outside the galaxy, or over a crowd", () => {
    const px = (d: number, up: number, side: number) => {
      const e = engine();
      e.cells.cells[0]!.systems = 400_000;
      e.pointUniforms.uMode.value = 3;
      const t = e.controls.target;
      t.x += side;
      t.y += up;
      e.camera.position.set(t.x, t.y + d, t.z);
      starView(real(e), d);
      return e.pointUniforms.uStarPx.value;
    };
    expect(px(241_000, 0, 60_000)).toBe(1.5);
    expect(px(8_000, 0, 60_000)).toBe(1.5);
    // 2,000 ly over a full cell, looking down on it from 2,000 more: no bigger than with nothing there, and no disc.
    expect(px(2_000, 2_000, 0)).toBeLessThan(px(2_000, 2_000, 60_000));
    expect(px(2_000, 2_000, 60_000)).toBeLessThan(6);
    // Close to a lonely system there is still room for a star.
    expect(px(100, 0, 60_000)).toBe(34);
  });

  it("fade with the distance behind the camera's target close in, and count the same from outside the galaxy", () => {
    expect(at(300).fade).toBe(2);
    expect(at(110_000).fade).toBe(0);
    expect(at(110_000).long).toBe(1);
  });

  it("leave the other colourings as they were", () => {
    expect(at(1_500, 0)).toMatchObject({ long: 0, light: 0.5, px: 1.5 });
  });

  it("make stars of the layers' marks too, with less glow from further out, and dots again in the other colourings", () => {
    expect(at(100).marks).toBe(1);
    expect(at(700).marks).toBeLessThan(at(300).marks);
    expect(at(50_000).marks).toBeCloseTo(0.05); // a star still: 0 is the dot
    for (const mode of [0, 1, 2]) expect(at(100, mode).marks).toBe(0);
  });
});
