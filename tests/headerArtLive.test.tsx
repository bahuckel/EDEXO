/**
 * @vitest-environment jsdom
 *
 * The header picture while the app runs (src/client/HeaderArt.tsx): it draws only while somebody can see it, its
 * plants are never left half grown, a graphics reset makes it anew, and Off lets go of what it held.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type GroundDone = (picture: unknown, id: number) => void;
const s = vi.hoisted(() => ({
  mode: "turning",
  motion: "full",
  asks: [] as { what: { after: number | null } | null; done: (picture: unknown, id: number) => void; grown?: number }[],
  busy: false,
  scenes: [] as { step: ReturnType<typeof import("vitest").vi.fn>; setGround: ReturnType<typeof import("vitest").vi.fn> }[],
  closed: 0,
  skies: 0,
  ended: 0,
}));
vi.mock("../src/client/headerArt/mode", () => ({ useHeaderArtMode: () => s.mode, useHeaderArtColours: () => "real" }));
vi.mock("../src/client/motionCore", () => ({ MOTION_EVENT: "test:motion", motionLevel: () => s.motion }));
vi.mock("../src/client/headerArt/groundPage", () => ({
  groundPossible: () => true,
  closeGround: () => void s.closed++,
  askGround: (what: { after: number | null } | null, _sun: unknown, done: GroundDone, grown?: number) => {
    if (!what && s.busy) return false;
    s.asks.push({ what, done, grown });
    return true;
  },
}));
vi.mock("../src/client/headerArt/groundScene", async (orig) => ({
  ...(await orig<typeof import("../src/client/headerArt/groundScene")>()),
  groundScene: () => {
    const scene = { step: vi.fn(), fit: vi.fn(), setSky: vi.fn(), setGround: vi.fn(), sky: null };
    s.scenes.push(scene);
    return scene;
  },
}));
vi.mock("../src/client/headerArt/skyPage", () => ({
  askSky: (_want: unknown, done: (sky: unknown, before: null) => void) => {
    s.skies++;
    done({ key: "k", image: {}, geometry: {} }, null);
  },
  closeSky: () => {},
  isLastSky: () => true,
  forgetSky: () => null,
  endSky: () => {
    s.ended++;
    return null;
  },
}));
const { HeaderArt } = await import("../src/client/HeaderArt");

let host: HTMLElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;
let seen: (on: boolean) => void;
const show = (props: object = {}) => act(async () => root.render(<HeaderArt system="Somewhere" bodyKey="1" planetClass="Rocky body" plants="" {...props} />));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** The screen draws one frame, 100 ms on. */
const frame = () =>
  act(async () => {
    vi.advanceTimersByTime(100);
    const due = [...frames.values()];
    frames.clear();
    for (const f of due) f(performance.now());
  });
const picture = () => ({ close: vi.fn() });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(s, { mode: "turning", motion: "full", asks: [], busy: false, scenes: [], closed: 0, skies: 0, ended: 0 });
  frames = new Map();
  let ids = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => (frames.set(++ids, f), ids));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (list: { isIntersecting: boolean }[]) => void) { seen = (on) => cb([{ isIntersecting: on }]); }
    observe() {}
    disconnect() {}
  });
  host = document.body.appendChild(document.createElement("header"));
  Object.defineProperties(host, { clientWidth: { value: 1200 }, clientHeight: { value: 140 } });
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.classList.remove("window-minimised");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("draws only while it is on the screen: not behind another tab, nor in a minimised window", async () => {
  await show();
  await wait(20);
  s.asks[0]!.done(picture(), 7);
  const drawn = () => s.scenes[0]!.step.mock.calls.length;
  await frame();
  expect(drawn()).toBeGreaterThan(1);
  act(() => seen(false));
  await frame();
  const before = drawn();
  await frame();
  expect([drawn(), frames.size]).toEqual([before, 0]);
  act(() => seen(true));
  await frame();
  expect(drawn()).toBe(before + 1);

  const minimise = (on: boolean) =>
    act(() => {
      document.documentElement.classList.toggle("window-minimised", on);
      window.dispatchEvent(new Event("edexo:window-minimised"));
    });
  minimise(true);
  await frame();
  await frame();
  expect([drawn(), frames.size]).toEqual([before + 1, 0]);
  minimise(false);
  await frame();
  expect(drawn()).toBe(before + 2);
});

it("shows the plants grown when Motion goes off while they are still to come up", async () => {
  await show();
  await wait(20);
  // Asked for with its plants still in the ground.
  expect(s.asks[0]!.grown).toBe(0);
  s.motion = "off";
  act(() => void window.dispatchEvent(new Event("test:motion")));
  s.asks[0]!.done(picture(), 1);
  expect(s.asks.at(-1)!.what).toBeNull();
  expect(s.asks.at(-1)!.grown).toBeGreaterThan(1);
});

it("lights it once more, grown, when Motion goes off while the worker is drawing", async () => {
  await show();
  await wait(20);
  s.asks[0]!.done(picture(), 1);
  await frame();
  const last = s.asks.at(-1)!;
  expect([last.what, last.grown! < 1]).toEqual([null, true]);
  s.busy = true;
  s.motion = "off";
  act(() => void window.dispatchEvent(new Event("test:motion")));
  expect(s.asks.at(-1)).toBe(last);
  s.busy = false;
  last.done(picture(), 2);
  expect(s.asks.at(-1)).not.toBe(last);
  expect(s.asks.at(-1)!.grown).toBeGreaterThan(1);
});

it("makes land and sky anew after a graphics reset, and tells the worker which ground is on show", async () => {
  await show();
  await wait(20);
  s.asks[0]!.done(picture(), 7);
  const canvas = host.querySelector(".header-art > div")!.appendChild(document.createElement("canvas"));
  act(() => void canvas.dispatchEvent(new Event("contextrestored")));
  await wait(700);
  const again = s.asks.filter((a) => a.what);
  expect([again.length, s.skies, again[1]!.what!.after]).toEqual([2, 2, 7]);
});

it("lets go of its workers when it is switched off, and of the ground's in Calm", async () => {
  await show();
  await wait(20);
  s.mode = "off";
  await show({ plants: "a" });
  expect([s.closed, s.ended, host.querySelector(".header-art")!.children.length]).toEqual([1, 1, 0]);
});
