// @vitest-environment jsdom
/**
 * The galaxy map drawn again: with Elite controls it opens on the view it was left at, from below the plane too; and
 * after another galaxy index was downloaded the targets skipped in the old one are not left out of the next search.
 */
import { act, useEffect, useRef } from "react";
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useKeptState } from "../src/client/useKeptState";
import { answerWith, screen, type Screen } from "./helpers/screen";

const made = vi.hoisted(() => ({ engines: [] as unknown[], onIndexReplaced: () => {} }));
vi.mock("../src/client/regionBackdrop", async (original) => ({
  ...(await original<typeof import("../src/client/regionBackdrop")>()),
  galaxyPictureSprites: async () => null,
}));
vi.mock("../src/client/galaxy3d/capabilities", () => ({ detectGraphics: () => ({ tier: "full", renderer: "a card" }) }));
// The engine without its drawing: the camera and its controls are the real ones.
vi.mock("../src/client/galaxy3d/GalaxyEngine", async () => {
  const { MapControls } = await import("three/examples/jsm/controls/MapControls.js");
  const { configureControls } = await import("../src/client/galaxy3d/engineControls");
  const { applyControlMode } = await import("../src/client/galaxy3d/eliteControls");
  class GalaxyEngine {
    camera = new THREE.PerspectiveCamera(50, 1.6, 1, 500_000);
    controls: InstanceType<typeof MapControls>;
    selected = null;
    constructor(el: HTMLElement, opts: { onIndexReplaced: () => void }) {
      this.camera.position.set(0, 30_000, 1);
      this.controls = new MapControls(this.camera, el);
      configureControls(this.controls);
      made.engines.push(this);
      made.onIndexReplaced = opts.onIndexReplaced;
      // Whatever else the page calls does nothing here.
      return new Proxy(this, { get: (t, k) => (k in t ? Reflect.get(t, k) : () => undefined) });
    }
    setEliteControls(on: boolean) {
      applyControlMode(this.controls, this.camera, on);
    }
    async load() {}
    getStats() {
      return { distanceLy: 500 };
    }
  }
  return { GalaxyEngine };
});

let s: Screen;
beforeEach(() => {
  made.engines.length = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); // prettier-ignore
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  s = screen();
});
afterEach(() => {
  s.close();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("opens on the view from below the plane it was left at", async () => {
  answerWith(() => null);
  const { useGalaxyEngine } = await import("../src/client/galaxyMap/useGalaxyEngine");
  const graphics = { tier: "full" } as never;
  const still = { hoverStore: { set: () => {} } as never, track: ((_l: string, p: Promise<unknown>) => p) as never, set: () => {} };
  const Map_ = () => {
    const host = useRef<HTMLDivElement>(null);
    const ref = useRef<never>(null as never);
    const engine = useRef<{ setEliteControls: (on: boolean) => void } | null>(null);
    const loadMine = useRef(null);
    const elite = useRef(true);
    useGalaxyEngine({
      host, labelLayer: ref, engine: engine as never, panelOpen: ref, regionData: ref, outlines: ref, graphics, setStats: still.set, hoverStore: still.hoverStore,
      setSelection: still.set, setCodexRegion: still.set, track: still.track, setRegionAnchors: still.set, loadMine, setMine: still.set, eliteRef: elite, onIndexReplaced: still.set,
    }); // prettier-ignore
    // As the page does, once the engine is there.
    useEffect(() => engine.current?.setEliteControls(true), []);
    return <div ref={host} />;
  };
  const camera = () => made.engines.at(-1) as { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update: () => void } };
  await s.show(<Map_ />);
  camera().controls.target.set(100, 40, 200);
  camera().camera.position.set(100, -460, 700);
  camera().controls.update();
  const left = camera().camera.position.toArray();
  expect(left[1]).toBeLessThan(0);
  await s.show(<p>another tab</p>);
  await s.show(<Map_ />);
  expect(made.engines).toHaveLength(2);
  camera().camera.position.toArray().forEach((v, i) => expect(v).toBeCloseTo(left[i]!, 3));
  camera().controls.target.toArray().forEach((v, i) => expect(v).toBeCloseTo([100, 40, 200][i]!, 3));
});

it("starts the targets afresh after another galaxy index was downloaded", async () => {
  const target = { ordinal: 41, name: "Old Place", x: 1, y: 2, z: 3, value: 10, distanceLy: 5 };
  const asked = answerWith((url) => (url.startsWith("/api/galaxy/next") ? { target: null, from: null } : null));
  const Before = () => {
    useKeptState("galaxy.skipped", [7, 8]);
    useKeptState("galaxy.target", { target, from: null });
    useKeptState("galaxy.drawer", "targets");
    return null;
  };
  await s.show(<Before />);
  const { GalaxyMap3D } = await import("../src/client/GalaxyMap3D");
  await s.show(<GalaxyMap3D />);
  expect(s.text()).toContain("Old Place");
  await act(async () => made.onIndexReplaced());
  expect(s.text()).not.toContain("Old Place");
  await s.click(s.button("Next target"));
  const next = asked.filter((a) => a.url.startsWith("/api/galaxy/next"));
  expect(next).toHaveLength(1);
  expect(next[0]!.url).not.toContain("exclude");
});
