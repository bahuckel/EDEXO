/**
 * @vitest-environment jsdom
 *
 * How one header picture gives way to the next (src/client/headerArt/stage.ts, skyPage.ts): what is on show stays
 * until the next one is up, a change in the middle of a change starts from what the screen shows, a picture and its sky
 * are freed once nobody shows them, and a sky that stays the same is not painted again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurningScene } from "../src/client/headerArt/scene";
import { artStage } from "../src/client/headerArt/stage";

interface Fade { from: number; to: number; ms: number; onfinish: (() => void) | null; cancelled: boolean; cancel(): void }
const fades = new Map<HTMLElement, Fade[]>();
const lastFade = (el: HTMLElement) => fades.get(el)!.at(-1)!;

const sky = (name: string) => ({ name, close: vi.fn() }) as unknown as CanvasImageSource & { close: ReturnType<typeof vi.fn> };
const scene = (image: CanvasImageSource | null = null) => {
  const s = { sky: image, step: vi.fn(), fit: vi.fn(), end: vi.fn(), setSky: vi.fn() };
  return s as typeof s & TurningScene;
};
const layers = () => document.createElement("div");

describe("the stage of the header picture", () => {
  let box: HTMLElement;
  beforeEach(() => {
    box = document.body.appendChild(document.createElement("div"));
    fades.clear();
    HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown, o: unknown) {
      const [a, b] = frames as { opacity: number }[];
      const fade: Fade = { from: a!.opacity, to: b!.opacity, ms: (o as { duration: number }).duration, onfinish: null, cancelled: false, cancel() { this.cancelled = true; } };
      fades.set(this, [...(fades.get(this) ?? []), fade]);
      return fade as unknown as Animation;
    };
  });
  afterEach(() => {
    box.remove();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  it("keeps the old picture until the new one is up, then frees it", () => {
    const gone = vi.fn();
    const stage = artStage(box, gone);
    expect(stage.empty()).toBe(true);
    const [a, b] = [layers(), layers()];
    const [skyA, skyB] = [sky("a"), sky("b")];
    const [sa, sb] = [scene(skyA), scene(skyB)];
    stage.show(a, sa, 0);
    expect([...box.children]).toEqual([a]);
    stage.show(b, sb, 900);
    expect([...box.children]).toEqual([a, b]);
    expect(b.style.mixBlendMode).toBe("plus-lighter");
    expect([lastFade(a).to, lastFade(b).from, lastFade(b).to, lastFade(b).ms]).toEqual([0, 0, 1, 900]);
    expect(sa.end).not.toHaveBeenCalled();
    stage.step(0.25);
    stage.fit(800, 200);
    for (const s of [sa, sb]) {
      expect(s.step).toHaveBeenCalledWith(0.25);
      expect(s.fit).toHaveBeenCalledWith(800, 200);
    }
    expect(stage.uses(skyA)).toBe(true);
    lastFade(b).onfinish!();
    expect([...box.children]).toEqual([b]);
    expect(b.style.mixBlendMode).toBe("");
    expect(sa.end).toHaveBeenCalledTimes(1);
    expect(gone.mock.calls).toEqual([[skyA]]);
    expect(stage.uses(skyA)).toBe(false);
  });

  it("goes on from what the screen shows when another picture comes in the middle", () => {
    const stage = artStage(box, vi.fn());
    const [a, b, c] = [layers(), layers(), layers()];
    stage.show(a, scene(), 0);
    stage.show(b, scene(), 900);
    const first = lastFade(b);
    a.style.opacity = "0.7";
    b.style.opacity = "0.3";
    stage.show(c, scene(), 900);
    expect([lastFade(a).from, lastFade(b).from, lastFade(b).to]).toEqual([0.7, 0.3, 0]);
    // The change it was in the middle of does not end the new one.
    expect(first.cancelled).toBe(true);
    first.onfinish!();
    expect([...box.children]).toEqual([a, b, c]);
    lastFade(c).onfinish!();
    expect([...box.children]).toEqual([c]);
  });

  it("changes at once without motion, and leaves nothing behind", () => {
    const gone = vi.fn();
    const stage = artStage(box, gone);
    const [a, b] = [layers(), layers()];
    stage.show(a, scene(sky("a")), 0);
    stage.show(b, scene(sky("b")), 0);
    expect([...box.children]).toEqual([b]);
    expect(fades.size).toBe(0);
    stage.clear();
    expect(box.children.length).toBe(0);
    expect(stage.empty()).toBe(true);
    expect(gone).toHaveBeenCalledTimes(2);
  });
});

describe("the sky picture is painted once", () => {
  interface Job { id: number; seed: number; look: { plants: unknown[] } }
  let jobs: Job[];
  let answer: (id: number, bitmap: unknown) => void;
  let workers: { gone: boolean }[];
  beforeEach(() => {
    vi.resetModules();
    jobs = [];
    vi.stubGlobal("OffscreenCanvas", class {});
    workers = [];
    vi.stubGlobal("Worker", class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      gone = false;
      constructor() {
        answer = (id, bitmap) => this.onmessage!({ data: { id, bitmap } });
        workers.push(this);
      }
      terminate() { this.gone = true; }
      postMessage(job: Job) { jobs.push(job); }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const want = async (seed: number, o: object = {}) => {
    const { artLook } = await import("../src/client/headerArt/looks");
    const look = artLook({ colours: "real", accent: "255, 138, 31", starType: "F", atmosphere: null, planetClass: "Rocky body", seed, bodySeed: 1, plants: [], ...o });
    return { geometry: { w: 100, h: 50 }, seed, calm: false, look } as unknown as Parameters<typeof import("../src/client/headerArt/skyPage").askSky>[0];
  };

  it("for a system, whatever body of it is shown", async () => {
    const { askSky, isLastSky } = await import("../src/client/headerArt/skyPage");
    const done = vi.fn();
    askSky(await want(1), done);
    expect(jobs.length).toBe(1);
    expect(jobs[0]!.look.plants).toEqual([]);
    const one = sky("one");
    answer(jobs[0]!.id, one);
    expect(done).toHaveBeenCalledTimes(1);
    expect(isLastSky(one)).toBe(true);
    askSky(await want(1, { atmosphere: "Ammonia", planetClass: "Icy body", bodySeed: 9 }), done);
    expect(jobs.length).toBe(1);
    expect(done).toHaveBeenCalledTimes(2);
    expect(done.mock.calls[1]![0].image).toBe(one);
  });

  it("again for another system, handing back the one before it", async () => {
    const { askSky, isLastSky } = await import("../src/client/headerArt/skyPage");
    const done = vi.fn();
    const [one, two] = [sky("one"), sky("two")];
    askSky(await want(1), done);
    answer(jobs[0]!.id, one);
    askSky(await want(2), done);
    expect(jobs.length).toBe(2);
    answer(jobs[1]!.id, two);
    expect(done.mock.calls[1]![1]).toBe(one);
    expect([isLastSky(one), isLastSky(two)]).toEqual([false, true]);
    expect(one.close).not.toHaveBeenCalled();
  });

  it("and only the newest wish is answered: a late one is freed", async () => {
    const { askSky } = await import("../src/client/headerArt/skyPage");
    const [first, second] = [vi.fn(), vi.fn()];
    askSky(await want(1), first);
    askSky(await want(2), second);
    const late = sky("late");
    answer(jobs[0]!.id, late);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(late.close).toHaveBeenCalledTimes(1);
    answer(jobs[1]!.id, sky("two"));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("is painted anew once the kept one was let go, by a new worker after the picture was Off", async () => {
    const { askSky, endSky, forgetSky } = await import("../src/client/headerArt/skyPage");
    const done = vi.fn();
    const one = sky("one");
    askSky(await want(1), done);
    answer(jobs[0]!.id, one);
    expect(forgetSky()).toBe(one);
    askSky(await want(1), done);
    expect(jobs.length).toBe(2);
    const two = sky("two");
    answer(jobs[1]!.id, two);
    expect([endSky(), workers.map((w) => w.gone)]).toEqual([two, [true]]);
    askSky(await want(1), done);
    expect([jobs.length, workers.length]).toEqual([3, 2]);
  });
});

describe("the ground's worker", () => {
  interface Job { id: number; scene?: unknown; after?: number | null }
  let jobs: Job[];
  let workers: { gone: boolean; onmessage: ((e: { data: unknown }) => void) | null }[];
  let fails: boolean;
  beforeEach(() => {
    vi.resetModules();
    jobs = [];
    workers = [];
    fails = false;
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("Worker", class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      gone = false;
      constructor() {
        if (fails) throw new Error("no worker");
        workers.push(this);
      }
      terminate() { this.gone = true; }
      postMessage(job: Job) { jobs.push(job); }
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const sun = {} as never;
  const scene = (after: number | null = null) => ({ scene: {} as never, scale: 1, after });

  it("names each picture's ground, and the one on show when the next is asked for", async () => {
    const { askGround } = await import("../src/client/headerArt/groundPage");
    const done = vi.fn();
    askGround(scene(), sun, done);
    const picture = sky("ground");
    workers[0]!.onmessage!({ data: { id: jobs[0]!.id, picture } });
    expect(done).toHaveBeenCalledWith(picture, jobs[0]!.id);
    askGround(scene(jobs[0]!.id), sun, done);
    expect(jobs[1]!.after).toBe(jobs[0]!.id);
  });

  it("says so when no worker can be opened", async () => {
    fails = true;
    const { askGround, groundPossible } = await import("../src/client/headerArt/groundPage");
    const done = vi.fn();
    expect(askGround(scene(), sun, done)).toBe(true);
    expect(done.mock.calls).toEqual([[null, 0]]);
    expect(groundPossible()).toBe(false);
  });

  it("is let go when nobody shows it, and opened again for the next ground only", async () => {
    const { askGround, closeGround } = await import("../src/client/headerArt/groundPage");
    const done = vi.fn();
    askGround(scene(), sun, done);
    closeGround();
    expect(workers[0]!.gone).toBe(true);
    // There is no last ground to light again.
    expect(askGround(null, sun, done)).toBe(false);
    expect(workers.length).toBe(1);
    expect(done).not.toHaveBeenCalled();
    askGround(scene(), sun, done);
    expect([workers.length, jobs.length]).toEqual([2, 2]);
  });
});
