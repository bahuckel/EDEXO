/**
 * The 3D map's pointers and routes: the chosen system's name, mark and edge arrow, the bookmarks' pins and names
 * (client/galaxy3d/pointers.ts, engineLabels.ts, engineMarkers.ts, enginePicking.ts) and the neon lines (neonLines.ts).
 */
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { emitLabels } from "../src/client/galaxy3d/engineLabels.js";
import { pinAt, placeChosen, setMarkers, setPathLine, setRoute } from "../src/client/galaxy3d/engineMarkers.js";
import { hoverAt } from "../src/client/galaxy3d/enginePicking.js";
import type { EngineLabel, MarkerItem } from "../src/client/galaxy3d/engineTypes.js";
import type { GalaxyEngine } from "../src/client/galaxy3d/GalaxyEngine.js";
import { placeLabels } from "../src/client/galaxy3d/labelPlacement.js";
import { LABEL_H, labelWidth } from "../src/client/galaxy3d/mapConstants.js";
import { reachUniforms } from "../src/client/galaxy3d/engineReach.js";
import { NeonLayer } from "../src/client/galaxy3d/neonLines.js";
import { mapRoom } from "../src/client/galaxyMap/useGalaxyEngine.js";
import { PIN_PX, edgeArrow, makeChosenMark, makeShipMark } from "../src/client/galaxy3d/pointers.js";

const W = 1600;
const H = 900;
const ROOM = { left: 20, top: 60, right: 1220, bottom: 840 };

/** The engine as far as names and pins go: the camera 1,000 ly over Sol, looking down at it. */
function engine() {
  const camera = new THREE.PerspectiveCamera(50, W / H, 1, 200_000);
  camera.position.set(0, 1000, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const labels: EngineLabel[] = [];
  const pixelRatio = { value: 1 };
  const e = {
    camera,
    host: { clientWidth: W, clientHeight: H },
    controls: { target: new THREE.Vector3() },
    opts: { onLabels: (l: EngineLabel[]) => void labels.splice(0, labels.length, ...l), room: () => ROOM, onHover: vi.fn() },
    selected: null as unknown,
    selectedName: null as string | null,
    labelsOn: true,
    planStops: [] as unknown[],
    badges: [] as { x: number; y: number; z: number; text: string }[],
    anchors: [],
    shownGroups: [],
    systemLabels: [] as unknown[],
    names: new Map<number, string>(),
    stats: { level: 80 },
    markerLayers: new Map(),
    markerScale: { value: 1 },
    reach: reachUniforms(),
    overlay: new THREE.Scene(),
    ringUniforms: { uPixelRatio: pixelRatio },
    chosenMark: makeChosenMark(pixelRatio),
    shipMarker: makeShipMark(pixelRatio, 0x12cfff),
    routeLine: null,
    routeSig: "",
    hoverMarker: new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3))),
    hovered: null,
    fineDistance: 0,
    pathLines: new Map(),
    neon: new NeonLayer(3.5),
    invalidate: vi.fn(),
  };
  return { e, eng: e as unknown as GalaxyEngine, labels, kinds: () => labels.map((l) => l.kind) };
}
const sol = { x: 0, y: 0, z: 0 };
const pin = (id: string, at: { x: number; y: number; z: number }, label?: string): MarkerItem => ({ id, ...at, color: [1, 0.8, 0.2], size: PIN_PX, ...(label ? { label } : {}) });

describe("the arrow at the map's edge", () => {
  const view = { width: W, height: H };
  it("is not there while the system is on the screen", () => {
    expect(edgeArrow({ x: 800, y: 450, behind: false }, ROOM, view)).toBeNull();
    expect(edgeArrow({ x: 1500, y: 450, behind: false }, ROOM, view)).toBeNull();
  });
  it("stands on the free part's edge and points the way", () => {
    expect(edgeArrow({ x: 5000, y: 450, behind: false }, ROOM, view)).toEqual({ x: 1220, y: 450, turn: 90 });
    expect(edgeArrow({ x: 620, y: -3000, behind: false }, ROOM, view)).toEqual({ x: 620, y: 60, turn: 0 });
    const left = edgeArrow({ x: -2000, y: 1200, behind: false }, ROOM, view)!;
    expect(left.x).toBe(20);
    expect(left.turn).toBeLessThan(-90);
  });
  it("is there for a system that lies under the open panel, or the open menu", () => {
    const covers = [
      { left: 0, top: 80, right: 300, bottom: 500 },
      { left: 1220, top: 0, right: W, bottom: H },
    ];
    const room = { left: 410, top: 80, right: 1110, bottom: 824, covers };
    expect(edgeArrow({ x: 1500, y: 452, behind: false }, room, view)).toEqual({ x: 1110, y: 452, turn: 90 });
    expect(edgeArrow({ x: 200, y: 452, behind: false }, room, view)).toMatchObject({ x: 410, turn: -90 });
    // Below the menu, and beside the panel, it can be seen.
    expect(edgeArrow({ x: 200, y: 700, behind: false }, room, view)).toBeNull();
    expect(edgeArrow({ x: 1180, y: 452, behind: false }, room, view)).toBeNull();
  });
  it("knows the side panel and the menu as they are on the page", () => {
    const at = (x: number, y: number, panel: boolean, menu: boolean) => {
      const drawer = { offsetLeft: 10, offsetTop: 80, offsetWidth: 290, offsetHeight: 420 };
      const screen = { querySelector: () => (menu ? drawer : null), style: { getPropertyValue: () => "64px" } };
      const el = { clientWidth: W, clientHeight: H, parentElement: screen } as unknown as HTMLElement;
      return edgeArrow({ x, y, behind: false }, mapRoom(el, panel), view);
    };
    expect([at(1500, 450, true, false), at(200, 450, false, true)]).toEqual([expect.objectContaining({ turn: 90 }), expect.objectContaining({ x: 410 })]);
    expect([at(1500, 450, false, true), at(200, 450, true, false), at(200, 700, true, true)]).toEqual([null, null, null]);
  });
  it("is there for a system behind the camera even where its place falls on the screen", () => {
    expect(edgeArrow({ x: 800, y: 450, behind: true }, ROOM, view)).not.toBeNull();
  });
});

describe("the chosen system", () => {
  it("has its name under it, with Names off too, and no second time among the others", () => {
    const { e, eng, labels } = engine();
    e.selected = { kind: "index", ordinal: 7, ...sol };
    e.selectedName = "Sol";
    e.names.set(7, "Sol");
    e.systemLabels = [{ ordinal: 7, ...sol, value: 5 }];
    for (const on of [true, false]) {
      e.labelsOn = on;
      emitLabels(eng);
      expect(labels.filter((l) => l.text === "Sol").map((l) => l.kind)).toEqual(["chosen"]);
    }
  });

  it("keeps other systems' names off its mark, but not a badge", () => {
    const { e, eng, labels } = engine();
    e.selected = { kind: "index", ordinal: 7, ...sol };
    e.selectedName = "Sol";
    e.names.set(8, "Neighbour");
    e.systemLabels = [{ ordinal: 8, ...sol, value: 5 }];
    e.badges = [{ ...sol, text: "YOUR COLONY" }];
    emitLabels(eng);
    const drawn = () =>
      placeLabels(labels.map((l) => ({ ...l, w: l.box?.w ?? labelWidth(l), h: l.box?.h ?? LABEL_H })), { width: W, height: H }).map((p) => p.id);
    expect(drawn()).toEqual(["chosen", "b0"]);
    e.badges = [];
    emitLabels(eng);
    expect(drawn()).toEqual(["chosen", "mark"]);
    e.selected = null;
    emitLabels(eng);
    expect(drawn()).toEqual(["s8"]);
  });

  it("out of view, is an arrow that says its name", () => {
    const { e, eng, labels } = engine();
    e.selected = { kind: "index", ordinal: 7, x: 9000, y: 0, z: 0 };
    e.selectedName = "Far Away";
    emitLabels(eng);
    expect(labels).toEqual([expect.objectContaining({ kind: "edge", text: "Far Away", x: ROOM.right })]);
    // Above the camera: behind it.
    e.selected = { kind: "index", ordinal: 7, x: 0, y: 5000, z: 0 };
    emitLabels(eng);
    expect(labels.map((l) => l.kind)).toEqual(["edge"]);
  });
});

describe("the bookmarks' pins", () => {
  it("are named close in only, and not with Names off", () => {
    const { e, eng, kinds } = engine();
    setMarkers(eng, "x-bookmarks", [pin("0", sol, "Home")], 3, "pin");
    emitLabels(eng);
    expect(kinds()).toEqual(["bookmark"]);
    e.labelsOn = false;
    emitLabels(eng);
    expect(kinds()).toEqual([]);
    e.labelsOn = true;
    e.camera.position.y = 20_000;
    e.camera.updateMatrixWorld();
    emitLabels(eng);
    expect(kinds()).toEqual([]);
  });

  it("are hit by the head as well as the tip, and a dot only on itself", () => {
    const { e, eng } = engine();
    const head = H / 2 - PIN_PX * 0.68;
    setMarkers(eng, "x-bookmarks", [pin("0", sol)], 3, "pin");
    hoverAt(eng, W / 2, head);
    expect(e.hovered).toMatchObject({ kind: "marker", layer: "x-bookmarks", id: "0" });
    hoverAt(eng, W / 2, H / 2);
    expect(e.hovered).toMatchObject({ kind: "marker" });
    hoverAt(eng, W / 2, head - 30);
    expect(e.hovered).toBeNull();
    setMarkers(eng, "x-bookmarks", [pin("0", sol)], 3);
    hoverAt(eng, W / 2, head - 6);
    expect(e.hovered).toBeNull();
  });

  it("lift the chosen system's arrow and a badge that stands there", () => {
    const { e, eng, labels } = engine();
    const tip = () => e.chosenMark.material.uniforms.uTip!.value as number;
    e.selected = { kind: "index", ordinal: 7, ...sol };
    e.badges = [];
    placeChosen(eng, e.selected as never);
    const low = tip();
    setMarkers(eng, "x-bookmarks", [pin("0", { x: 0.02, y: 0, z: 0 })], 3, "pin");
    expect(pinAt(eng, sol)).toBe(true);
    expect(tip()).toBeGreaterThan(low);
    e.badges = [{ ...sol, text: "YOUR COLONY" }];
    emitLabels(eng);
    const over = labels.find((l) => l.kind === "badge")!.y;
    setMarkers(eng, "x-bookmarks", [], 3, "pin");
    emitLabels(eng);
    expect(labels.find((l) => l.kind === "badge")!.y - over).toBe(PIN_PX);
    e.badges = [];
    placeChosen(eng, e.selected as never);
    expect(tip()).toBe(low);
  });
});

describe("where the commander is", () => {
  it("is a ship whose nose points away from the system before, up without one, and gone with the place", () => {
    const { e, eng } = engine();
    const from = () => (e.shipMarker.material.uniforms.uFrom!.value as THREE.Vector4).toArray();
    const here = { x: 30, y: 2, z: 40 };
    // The place itself may end the way, once or twice.
    setRoute(eng, [sol, { x: 10, y: 1, z: 20 }, here, { ...here }], here);
    expect(from()).toEqual([10, 1, -20, 1]);
    expect((e.shipMarker.geometry.getAttribute("position") as THREE.BufferAttribute).getZ(0)).toBe(-40);
    setRoute(eng, [], here);
    expect([from()[3], e.shipMarker.visible]).toEqual([0, true]);
    setRoute(eng, [sol, here], null);
    expect([from()[3], e.shipMarker.visible]).toEqual([0, false]);
  });
});

describe("the neon lines", () => {
  const route = [sol, { x: 10, y: 1, z: 20 }, { x: 30, y: 2, z: 40 }];

  it("are one strip a stretch, in three's space, and lie on the map while there is one", () => {
    const { e, eng } = engine();
    expect(e.neon.layer.visible).toBe(false);
    setPathLine(eng, "neutron-route", route, 0x7a4dff);
    const geo = e.pathLines.get("neutron-route").geometry as THREE.InstancedBufferGeometry;
    expect(geo.instanceCount).toBe(2);
    const [from, to] = ["aFrom", "aTo"].map((n) => geo.getAttribute(n) as THREE.InterleavedBufferAttribute);
    expect([from!.getX(1), from!.getY(1), from!.getZ(1)]).toEqual([10, 1, -20]);
    expect([to!.getX(1), to!.getY(1), to!.getZ(1)]).toEqual([30, 2, -40]);
    expect(e.neon.layer.visible).toBe(true);
    setPathLine(eng, "other", route.slice(0, 2), 0xffffff);
    setPathLine(eng, "neutron-route", [], 0x7a4dff);
    expect(e.neon.layer.visible).toBe(true);
    setPathLine(eng, "other", [sol], 0xffffff);
    expect(e.pathLines.size).toBe(0);
    expect(e.neon.layer.visible).toBe(false);
  });

  it("draw into a picture of the screen's size, and leave the screen as the target", () => {
    const { e, eng } = engine();
    const targets: unknown[] = [];
    const size = new THREE.Vector2(W, H);
    const renderer = {
      getDrawingBufferSize: (v: THREE.Vector2) => v.copy(size),
      getPixelRatio: () => 1,
      setRenderTarget: (t: unknown) => targets.push(t),
      setClearColor: vi.fn(),
      clear: vi.fn(),
      render: vi.fn(),
    };
    const draw = () => e.neon.render(renderer as never, e.camera, 1);
    draw();
    expect(renderer.render).not.toHaveBeenCalled();
    setPathLine(eng, "r", route, 0x7a4dff);
    draw();
    expect(targets.at(-1)).toBeNull();
    expect((targets[0] as THREE.WebGLRenderTarget).width).toBe(W);
    size.set(800, 600);
    draw();
    expect((targets[2] as THREE.WebGLRenderTarget).width).toBe(800);
  });
});
