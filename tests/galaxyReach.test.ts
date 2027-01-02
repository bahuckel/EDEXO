/**
 * The 3D map's View > Performance (client/galaxy3d/engineReach.ts): the overview in order of place (starOrder.ts), how
 * far and how wide the map draws on each level, which part of each cell, and that a system somebody filtered for or
 * plotted is never left out of it (engineFilter.ts, enginePicking.ts, engineData.ts, engineBackdrop.ts).
 */
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { TILE_ORIGIN, TILE_SIZE_LY } from "../src/shared/galaxyGrid.js";
import type { OverviewPoints } from "../src/client/galaxy3d/galaxyBinary.js";
import { drawClouds, makeCloudSheet } from "../src/client/galaxy3d/engineBackdrop.js";
import { drawApart } from "../src/client/galaxy3d/engineFilter.js";
import { makeCellMask } from "../src/client/galaxy3d/engineGl.js";
import { farLight, pace } from "../src/client/galaxy3d/engineFrame.js";
import { hoverAt } from "../src/client/galaxy3d/enginePicking.js";
import {
  CLOSE_UP,
  DEFAULT_LEVEL,
  MAP_LEVELS,
  MANY_RUNS,
  chooseDrawn,
  drawRuns,
  inReach,
  look,
  pointAt,
  reachUniforms,
  seen,
  shareCode,
} from "../src/client/galaxy3d/engineReach.js";
import { arrange, evenStep, stepFor, stepSize, type StarOrder } from "../src/client/galaxy3d/starOrder.js";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine.js";

const W = 1600;
const H = 900;
const [LOW, MEDIUM, HIGH, ULTRA] = [0, 1, 2, 3];

/** An overview of cells in a row along x, each with so many systems, mixed as the index has them. */
function overview(perCell: number[]): OverviewPoints {
  const step = (TILE_SIZE_LY * perCell.length) / 65536;
  const places: number[][] = [];
  perCell.forEach((n, c) => {
    for (let i = 0; i < n; i++) places.push([c, i]);
  });
  places.sort((a, b) => ((a[1]! * 7919 + a[0]!) % 101) - ((b[1]! * 7919 + b[0]!) % 101));
  const count = places.length;
  // Inside its cell, clear of the sides: rounded to the overview's steps it stays there.
  const at = (k: number) => Math.round(((places[k]![0]! + 0.1 + (0.8 * places[k]![1]!) / perCell[places[k]![0]!]!) * TILE_SIZE_LY) / step) - 32768;
  return {
    count,
    min: [TILE_ORIGIN.x, TILE_ORIGIN.y + 10, TILE_ORIGIN.z + 10],
    step: [step, 0.001, 0.001],
    stride: 1,
    positions: Int16Array.from({ length: count * 3 }, (_, j) => (j % 3 ? 0 : at(j / 3))),
    tiers: Uint8Array.from({ length: count }, (_, k) => places[k]![0]!),
    species: Uint8Array.from({ length: count }, (_, k) => places[k]![1]! % 256),
    values: Uint16Array.from({ length: count }, (_, k) => places[k]![1]!),
  };
}
const bounds = (cells: number) => ({ min: { cx: 0, cy: 0, cz: 0 }, dims: { x: cells, y: 1, z: 1 } });

/** As much of the engine as the choice of what is drawn needs: the camera `up` ly over the first cell, looking down. */
function engine(level: number, up: number, order: StarOrder | null = null, cells = 1) {
  const camera = new THREE.PerspectiveCamera(50, W / H, 10, 1_000_000);
  const target = new THREE.Vector3(TILE_ORIGIN.x + TILE_SIZE_LY / 2, TILE_ORIGIN.y + TILE_SIZE_LY / 2, -(TILE_ORIGIN.z + TILE_SIZE_LY / 2));
  camera.position.copy(target).add(new THREE.Vector3(0, up, 0.01));
  camera.lookAt(target);
  const e = {
    camera,
    controls: { target },
    host: { clientWidth: W, clientHeight: H },
    level: MAP_LEVELS[level]!,
    reach: reachUniforms(),
    sight: new THREE.Frustum(),
    pointer: { x: 0, y: 0 },
    fineDistance: 20_000,
    tmpMat: new THREE.Matrix4(),
    tiles: new Map<string, { points: THREE.Points; middle: [number, number, number] }>(),
    order,
    mask: makeCellMask(bounds(cells)),
    overview: {},
    want: null as Float32Array | null,
    enough: null as Float32Array | null,
    runs: null as { first: Int32Array; count: Int32Array; n: number; evenly: number } | null,
    pointUniforms: { uViewH: { value: H } },
    stats: { drawn: 0, calls: 0 },
    lodDirty: false,
    settleAt: 0,
    ease: 1,
    invalidate: vi.fn(),
  };
  return { e, eng: e as unknown as GalaxyEngine };
}

describe("the overview in order of place", () => {
  const PER_CELL = [300, 5, 0, 120];

  it("has every system once, a cell after another, and says which it was", async () => {
    const o = overview(PER_CELL);
    const was = { ...o };
    const order = await arrange(o, bounds(4));
    expect([...order.from].sort((a, b) => a - b)).toEqual(Array.from({ length: 425 }, (_, i) => i));
    expect([...order.texel]).toEqual([0, 1, 3]);
    expect([...order.first]).toEqual([0, 300, 305]);
    expect([...order.count]).toEqual([300, 5, 120]);
    expect([...o.tiers]).toEqual([...Array(300).fill(0), ...Array(5).fill(1), ...Array(120).fill(3)]);
    order.from.forEach((was_, k) => {
      expect(o.values[k]).toBe(was.values[was_]);
      expect(o.species[k]).toBe(was.species[was_]);
      expect(o.positions[k * 3]).toBe(was.positions[was_ * 3]);
    });
    expect(order.middle[3]).toBeCloseTo(TILE_ORIGIN.x + 1.5 * TILE_SIZE_LY);
    expect(order.middle[5]).toBeCloseTo(-(TILE_ORIGIN.z + 0.5 * TILE_SIZE_LY));
  });

  it("makes the first part of a cell a fair sample of it: of ten in the order they came, spread over all of them", async () => {
    const n = 300;
    const order = await arrange(overview([n]), bounds(1));
    const ten = [...order.from.slice(0, 10)].sort((a, b) => a - b);
    const gaps = ten.map((v, i) => (ten[i + 1] ?? ten[0]! + n) - v);
    expect(Math.max(...gaps)).toBeLessThan((n / 10) * 2);
  });

  it("steps through any number of them without missing one", () => {
    for (const n of [1, 2, 3, 6, 97, 360, 1024]) {
      const seenOnes = new Set<number>();
      for (let k = 0, j = 0; k < n; k++, j = (j + evenStep(n)) % n) seenOnes.add(j);
      expect(seenOnes.size).toBe(n);
    }
  });
});

describe("the overview a few of every cell at a time", () => {
  it("has the first of each cell first, and every point once", async () => {
    const order = await arrange(overview([300, 5, 0, 120]), bounds(4));
    expect([...order.evenly.slice(0, 6)]).toEqual([0, 300, 305, 1, 301, 306]);
    expect([...order.evenly].sort((a, b) => a - b)).toEqual(Array.from({ length: 425 }, (_, i) => i));
    order.upTo.forEach((n, l) => {
      const size = stepSize(l);
      expect(n).toBe(Math.min(300, size) + Math.min(5, size) + Math.min(120, size));
    });
    expect(order.upTo.at(-1)).toBe(425);
  });

  it("knows the first step that has so many of each", () => {
    for (let l = 1; l < 60; l++) expect(stepSize(l)).toBeGreaterThan(stepSize(l - 1));
    for (const n of [1, 2, 3, 4, 5, 6, 7, 9, 31, 32, 33, 1_000, 300_000]) {
      const l = stepFor(n);
      expect(stepSize(l), `${n}`).toBeGreaterThanOrEqual(n);
      if (l) expect(stepSize(l - 1), `${n}`).toBeLessThan(n);
    }
  });
});

describe("how far and how wide the map draws", () => {
  it("is more on each level, High by default, and has no end on Ultra", () => {
    expect(MAP_LEVELS.map((l) => l.name)).toEqual(["Low", "Medium", "High", "Ultra"]);
    expect(MAP_LEVELS[DEFAULT_LEVEL]!.name).toBe("High");
    for (const k of ["reach", "perPixel", "stars", "closeUp", "cells", "clouds"] as const)
      for (let i = 1; i < 4; i++) expect(MAP_LEVELS[i]![k], `${k} ${i}`).toBeGreaterThanOrEqual(MAP_LEVELS[i - 1]![k]);
    const far = (level: number) => {
      const { e, eng } = engine(level, 1_000);
      look(eng);
      return e.reach.uReach.value;
    };
    expect(far(LOW)).toBeLessThan(far(MEDIUM));
    expect(far(MEDIUM)).toBeLessThan(far(HIGH));
    expect(far(HIGH)).toBeLessThan(10_000);
    expect(far(ULTRA)).toBeGreaterThan(1e8);
  });

  it("opens up from where single systems cannot be clicked any more", () => {
    for (const level of [LOW, MEDIUM, HIGH]) {
      const { e, eng } = engine(level, 40_000);
      look(eng);
      expect(e.reach.uReach.value).toBeGreaterThan(1e8);
      expect(e.reach.uCircle.value.z).toBe(0);
    }
  });

  it("is a circle round the pointer on Low, wider on Medium, the whole picture on High", () => {
    const { e, eng } = engine(LOW, 1_000);
    expect(pointAt(eng, 400, 450)).toBe(true);
    expect(e.invalidate).toHaveBeenCalled();
    look(eng);
    expect(inReach(eng, 400, 450, 1_000)).toBe(true);
    expect(inReach(eng, 400 + H * 0.21, 450, 1_000)).toBe(true);
    expect(inReach(eng, 400 + H * 0.23, 450, 1_000)).toBe(false);
    expect(inReach(eng, 400, 450 - H * 0.23, 1_000)).toBe(false);
    expect(inReach(eng, 400, 450, 5_000)).toBe(false);
    e.level = MAP_LEVELS[MEDIUM]!;
    look(eng);
    expect(inReach(eng, 400 + H * 0.4, 450, 1_000)).toBe(true);
    e.level = MAP_LEVELS[HIGH]!;
    look(eng);
    expect(inReach(eng, 1_590, 5, 1_000)).toBe(true);
    // No circle: the pointer moving asks for no new frame.
    e.invalidate.mockClear();
    expect(pointAt(eng, 800, 450)).toBe(false);
    expect(e.invalidate).not.toHaveBeenCalled();
  });

  it("leaves out what is behind the camera, beside it or past the reach", () => {
    const { e, eng } = engine(HIGH, 1_000);
    const t = e.controls.target;
    look(eng);
    expect(seen(eng, t.x, t.y, t.z, 10)).toBe(true);
    expect(seen(eng, t.x, t.y + 2_000, t.z, 10)).toBe(false);
    expect(seen(eng, t.x + 3_000, t.y, t.z, 10)).toBe(false);
    expect(seen(eng, t.x, t.y - 5_000, t.z, 10)).toBe(false);
    // On Low, beside the circle too.
    e.level = MAP_LEVELS[LOW]!;
    look(eng);
    expect(seen(eng, t.x, t.y, t.z, 10)).toBe(true);
    expect(seen(eng, t.x + 400, t.y, t.z, 10)).toBe(false);
  });
});

describe("what of the overview is drawn", () => {
  const PER_CELL = [60_000, 40, 0, 20_000];
  const sorted = () => arrange(overview(PER_CELL), bounds(4));

  it("is every system in sight close in, and a part of each crowded cell from afar, with the light of the rest", async () => {
    const { e, eng } = engine(HIGH, 3_000, await sorted(), 4);
    chooseDrawn(eng);
    expect(e.runs!.count[0]).toBeGreaterThanOrEqual(60_000);
    expect(e.mask.image.data![0]).toBe(0);
    e.camera.position.y += 300_000;
    chooseDrawn(eng);
    const r = e.runs!;
    // A few are not worth leaving out: the small cell is whole, and one run with the next.
    expect([...r.first.slice(0, r.n)]).toEqual([0, 60_000]);
    const big = r.count[0]!;
    const other = r.count[1]! - 40;
    expect(big).toBeLessThan(6_000);
    expect(e.stats.drawn).toBe(big + 40 + other);
    // What is drawn shines for all of them, to a twentieth.
    const light = (i: number, drawn: number) => 2 ** (e.mask.image.data![i]! / 16) * drawn;
    expect(light(0, big) / 60_000).toBeCloseTo(1, 1);
    expect(light(3, other) / 20_000).toBeCloseTo(1, 1);
  });

  it("is less on a lower level, and never more than the level's most", async () => {
    const order = await sorted();
    const drawn = [LOW, MEDIUM, HIGH, ULTRA].map((level) => {
      const { e, eng } = engine(level, 200_000, order, 4);
      chooseDrawn(eng);
      return e.stats.drawn;
    });
    for (let i = 1; i < 4; i++) expect(drawn[i]).toBeGreaterThan(drawn[i - 1]!);
    const { e, eng } = engine(HIGH, 3_000, order, 4);
    e.level = { ...MAP_LEVELS[HIGH]!, stars: 10_000 };
    chooseDrawn(eng);
    expect(e.stats.drawn).toBeLessThanOrEqual(10_100);
  });

  it("leaves a cell shown close up to its tile, and the tile to the camera's view", async () => {
    const { e, eng } = engine(HIGH, 3_000, await sorted(), 4);
    e.mask.image.data![0] = CLOSE_UP;
    const tile = (middle: [number, number, number]) => ({ points: new THREE.Points(), middle });
    const t = e.controls.target;
    e.tiles.set("in", tile([t.x, t.y, t.z]));
    e.tiles.set("behind", tile([t.x, t.y + 9_000, t.z]));
    chooseDrawn(eng);
    expect(e.runs!.first[0]).toBe(60_000);
    expect(e.mask.image.data![0]).toBe(CLOSE_UP);
    expect(e.tiles.get("in")!.points.layers.mask).toBe(1);
    expect(e.tiles.get("behind")!.points.layers.mask).toBe(0);
  });

  it("takes a few calls for a galaxy of many cells, not one for each", async () => {
    const cells = Array.from({ length: 600 }, (_, i) => (i % 9 ? 200 + (i % 50) : 3));
    cells[300] = 30_000;
    const { e, eng } = engine(HIGH, 500_000, await arrange(overview(cells), bounds(cells.length)), cells.length);
    e.controls.target.x = e.camera.position.x += 300 * TILE_SIZE_LY;
    e.level = { ...MAP_LEVELS[HIGH]!, perPixel: 8 };
    e.mask.image.data![5] = CLOSE_UP;
    chooseDrawn(eng);
    const r = e.runs!;
    expect(r.evenly).toBeGreaterThan(600);
    expect(r.n).toBeLessThanOrEqual(MANY_RUNS);
    expect(e.stats.calls).toBe(r.n + 1);
    expect(e.stats.drawn).toBeLessThan(60_000);
    expect(e.mask.image.data![5]).toBe(CLOSE_UP);
    // Each cell's drawn ones shine for all of it, the crowded one's too.
    const first = new Map([...r.first.slice(0, r.n)].map((f, i) => [f, r.count[i]!]));
    const size = stepSize([...e.order!.upTo].indexOf(r.evenly));
    for (const i of [1, 9, 300, 599]) {
      const base = Math.min(cells[i]!, size);
      const shown = base + (first.get(e.order!.first[i]! + base) ?? 0);
      const light = 2 ** (e.mask.image.data![i]! / 16) * shown;
      expect(Math.abs(light / cells[i]! - 1), `cell ${i}`).toBeLessThan(0.05);
    }
  });

  it("leaves no cell with a thin sample that was to show more, however many there are", async () => {
    // Some 150 of them in sight, the others beside it: of those the first few are drawn all the same.
    const cells = Array.from({ length: 600 }, () => 800);
    const { e, eng } = engine(HIGH, 60_000, await arrange(overview(cells), bounds(cells.length)), cells.length);
    e.controls.target.x = e.camera.position.x += 300 * TILE_SIZE_LY;
    e.level = { ...MAP_LEVELS[HIGH]!, perPixel: 1 };
    chooseDrawn(eng);
    const r = e.runs!;
    const size = stepSize([...e.order!.upTo].indexOf(r.evenly));
    const first = new Map([...r.first.slice(0, r.n)].map((f, i) => [f, r.count[i]!]));
    expect(r.evenly).toBeGreaterThan(0);
    expect(r.n).toBeGreaterThan(MANY_RUNS);
    e.want!.forEach((want, i) => {
      const shown = Math.min(800, size) + (first.get(i * 800 + size) ?? 0);
      expect(shown, `cell ${i}`).toBeGreaterThanOrEqual(Math.min(want, e.enough![i]!) / 1.25 - 1);
    });
  });

  it("is less while the camera moves and the frames come slowly, and whole again when it rests", async () => {
    const { e, eng } = engine(HIGH, 3_000, await sorted(), 4);
    chooseDrawn(eng);
    const whole = e.stats.drawn;
    e.settleAt = 1;
    e.ease = 0.25;
    chooseDrawn(eng);
    expect(e.stats.drawn).toBeLessThan(whole * 0.3);
    e.settleAt = 0;
    chooseDrawn(eng);
    expect(e.stats.drawn).toBe(whole);
  });

  it("keeps its light's code under the mark of a close-up cell", () => {
    expect(shareCode(100, 100)).toBe(0);
    expect(shareCode(200, 100)).toBe(16);
    expect(shareCode(1e9, 1)).toBeLessThan(CLOSE_UP);
  });

  it("goes to the card in one call, or run by run where that is not there", () => {
    const runs = { first: new Int32Array([0, 50, 0]), count: new Int32Array([10, 20, 0]), n: 2, evenly: 0 };
    const multiDrawArraysWEBGL = vi.fn();
    const gl = { POINTS: 0, UNSIGNED_INT: 5125, drawArrays: vi.fn(), drawElements: vi.fn(), getExtension: vi.fn((): unknown => ({ multiDrawArraysWEBGL })) };
    const eng = { runs, renderer: { getContext: () => gl } } as unknown as GalaxyEngine;
    drawRuns(eng);
    expect(multiDrawArraysWEBGL).toHaveBeenCalledWith(0, runs.first, 0, runs.count, 0, 2);
    gl.getExtension.mockReturnValue(null);
    drawRuns(eng);
    expect(gl.drawArrays.mock.calls).toEqual([[0, 0, 10], [0, 50, 20]]);
    expect(gl.drawElements).not.toHaveBeenCalled();
    runs.evenly = 99;
    drawRuns(eng);
    expect(gl.drawElements.mock.calls).toEqual([[0, 99, 5125, 0]]);
  });

  it("keeps step with the card: thinner while frames come slowly, back when they come quickly", () => {
    const e = { ease: 1, paceMs: 0, paceAt: 0, settleAt: 1 };
    let now = 5_000;
    const run = (n: number, ms: number) => {
      for (let i = 0; i < n; i++) pace(e as unknown as GalaxyEngine, (now += ms));
      return e.ease;
    };
    expect(run(60, 6)).toBe(1);
    expect(run(60, 16.7)).toBe(1);
    expect(run(60, 60)).toBeCloseTo(0.1);
    // A rest between two moves is no slow frame.
    expect(run(1, 30_000)).toBeCloseTo(0.1);
    expect(run(90, 8)).toBe(1);
    // Standing still, a frame now and then (a tile landed) says nothing about the card.
    e.settleAt = 0;
    expect(run(20, 200)).toBe(1);
  });

  it("gets no brighter on the way out: both layers of light give way to each other", () => {
    expect(farLight(5_000)).toEqual({ stars: 1, backdrop: 1 });
    expect(farLight(400_000)).toEqual({ stars: 0.5, backdrop: 0.5 });
    for (const [near, far] of [[6_000, 12_000], [12_000, 20_000], [20_000, 40_000]])
      expect(farLight(far!).stars).toBeLessThan(farLight(near!).stars);
  });
});

describe("what somebody asked for", () => {
  /** The overview with these values and matches, a floor and a filter (1 dims the rest, 2 hides it). */
  function filtered(values: number[], match: number[], floor: number, filter: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Int16Array(values.length * 3), 3));
    const e = {
      overview: new THREE.Points(geometry),
      overviewValues: new Uint16Array(values),
      overviewMatch: new Uint8Array(match),
      overviewMaterial: { uniforms: { uApart: { value: 0 }, uSample: { value: 1 } } },
      pointUniforms: { uMinValue: { value: floor }, uFilter: { value: filter } },
      points: new THREE.Scene(),
      apart: null as THREE.Points | null,
    };
    drawApart(e as unknown as GalaxyEngine);
    return e;
  }
  const list = (e: ReturnType<typeof filtered>) => (e.apart ? [...e.apart.geometry.index!.array] : null);

  it("is drawn one by one, whatever part of the rest is", () => {
    const e = filtered([5, 50, 7, 80], [0, 1, 1, 1], 20, 1);
    expect(list(e)).toEqual([1, 3]);
    expect(e.overviewMaterial.uniforms.uApart.value).toBe(1);
    expect(e.overview.visible).toBe(true);
    expect((e.apart!.material as THREE.ShaderMaterial).uniforms.uSample!.value).toBe(0);
    // Hidden by the filter, or under the floor alone: nothing of the rest shows.
    expect(filtered([5, 50], [0, 1], 0, 2).overview.visible).toBe(false);
    expect(filtered([5, 50], [0, 0], 20, 0).overview.visible).toBe(false);
  });

  it("changes with the filter, and goes with it", () => {
    const e = filtered([5, 50, 7, 80], [1, 0, 0, 0], 0, 2);
    const first = e.apart;
    e.overviewMatch[2] = 1;
    drawApart(e as unknown as GalaxyEngine);
    expect(list(e)).toEqual([0, 2]);
    expect(e.points.children).toEqual([e.apart]);
    expect(first).not.toBe(e.apart);
    e.pointUniforms.uFilter.value = 0;
    drawApart(e as unknown as GalaxyEngine);
    expect(e.apart).toBeNull();
    expect(e.points.children).toEqual([]);
    expect(e.overview.visible).toBe(true);
    // The overview's own points are still there for the next one.
    expect(e.overview.geometry.getAttribute("position").count).toBe(4);
  });

  it("is a crowd like the rest when nearly everything passes", () => {
    const n = 400_001;
    const e = filtered(Array(n).fill(9), Array(n).fill(1), 1, 0);
    expect(e.apart).toBeNull();
    expect(e.overview.visible).toBe(true);
    expect(e.overviewMaterial.uniforms.uApart.value).toBe(0);
  });

  it("can be clicked however far, the thousands you visited only as far as the map draws", () => {
    const { e, eng } = engine(HIGH, 1_000);
    const t = e.controls.target;
    const item = { id: "a", x: t.x, y: t.y - 8_000, z: -t.z, color: [1, 1, 1], size: 6 };
    const hit = (name: string) => {
      const onHover = vi.fn();
      const layer = { look: "dot", items: [item], points: { visible: true }, sx: new Float32Array(1), sy: new Float32Array(1), priority: 1 };
      Object.assign(e, {
        markerLayers: new Map([[name, layer]]),
        opts: { onHover },
        hovered: null,
        shownGroups: [],
        markerScale: { value: 1 },
        hoverMarker: new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3))),
        pickSystem: () => null,
      });
      look(eng);
      hoverAt(eng, W / 2, H / 2);
      return onHover.mock.calls.some((c) => JSON.stringify(c).includes('"a"'));
    };
    expect(hit("search")).toBe(true);
    expect(hit("you")).toBe(false);
    e.level = MAP_LEVELS[ULTRA]!;
    expect(hit("you")).toBe(true);
  });
});

describe("the clouds", () => {
  it("are drawn smaller on the lower levels, and only when they would come out different", () => {
    const { e, eng } = engine(HIGH, 1_000);
    const render = vi.fn();
    const c = {
      cloudSheet: makeCloudSheet(),
      cloudUniforms: { uOpacity: { value: 0.5 }, uScale: { value: 1 }, uMaxPx: { value: 1 }, uPart: { value: 1 } },
      clouds: [new THREE.Points()],
      photoOn: true,
      maxPointPx: 1024,
      tmpSize: new THREE.Vector2(),
      renderer: { getDrawingBufferSize: (v: THREE.Vector2) => v.set(W, H), setRenderTarget: vi.fn(), setClearColor: vi.fn(), clear: vi.fn(), render },
    };
    Object.assign(e, c);
    const size = () => [c.cloudSheet.target.width, c.cloudSheet.target.height];
    drawClouds(eng);
    drawClouds(eng);
    expect(render).toHaveBeenCalledTimes(1);
    expect(size()).toEqual([800, 450]);
    e.camera.position.x += 5;
    drawClouds(eng);
    expect(render).toHaveBeenCalledTimes(2);
    c.cloudUniforms.uOpacity.value = 0.6;
    drawClouds(eng);
    expect(render).toHaveBeenCalledTimes(3);
    e.level = MAP_LEVELS[ULTRA]!;
    drawClouds(eng);
    expect(size()).toEqual([W, H]);
    // Turned off: not drawn, not laid over the picture.
    c.cloudUniforms.uOpacity.value = 0;
    drawClouds(eng);
    expect(render).toHaveBeenCalledTimes(4);
    expect(c.cloudSheet.over.visible).toBe(false);
  });
});
